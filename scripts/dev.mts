import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { cancel, intro, isCancel, log, multiselect, outro, select } from '@clack/prompts';
import { defineCommand, runCommand } from 'citty';
import pc from 'picocolors';

import { isLocalDatabaseUrl } from '@moelian/db/local-guard';

import { ensureDevInfrastructure, runDevDoctor, stopDevInfrastructure } from './dev/infra.mts';
import {
  DevCliError,
  discoverEnvFiles,
  hasExplicitAppFlags,
  isRemoteHttpUrl,
  isValidDevEnvName,
  normalizeDevArgv,
  redactUrlHost,
  resolveDevProfile,
  resolveEnvFileName,
  resolveTargetPlan,
} from './dev/profile.mts';
import type {
  DevAppName,
  DevEnvName,
  DiscoveredEnvEntry,
  ParsedDevCliOptions,
} from './dev/profile.mts';
import { runDevProcesses } from './dev/runner.mts';
import { detectRuntime } from './dev/runtime.mts';
import { loadDevPromptState, saveDevPromptState } from './dev/state.mts';
import { loadEnvFileIfExists, nonEmptyEnv } from './local-env.mts';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const HELP_TEXT = [
  pc.bold('moelian dev'),
  '',
  pc.cyan('Usage:'),
  '  pnpm dev                          Interactive (1/2 apps -> 2/2 discovered envs)',
  '  pnpm dev [apps...] [options]      Direct non-interactive launch',
  '  pnpm dev doctor                   Check local toolchain, ports & discovered env files',
  '  pnpm dev down                     Stop local containers (postgres, redis, gateway)',
  '',
  pc.cyan('Apps (select one or more):'),
  '  --api                             Start @moelian/api',
  '  --admin                           Start @moelian/admin',
  '  --main                            Start @moelian/main',
  '  --all                             Shortcut for --api --admin --main',
  '',
  pc.cyan('Environment (auto-discovered from .env & .env.<name>.local):'),
  '  -e, --env <mock|env|name>         Target environment (default: mock)',
  '                                      mock   -> zero-config Docker + Caddy (ignores .env*)',
  '                                      env    -> .env',
  '                                      <name> -> .env.<name>.local (e.g. sit, pre, uat)',
  '',
  pc.cyan('Modifiers:'),
  '  --reset                           Reset local dev seed (local DB + --api only)',
  '  --no-gateway                      Disable OrbStack Caddy gateway (localhost fallback)',
  '  -v, --verbose                     Enable API debug logging (disable noise filter)',
  '  -h, --help                        Show help',
  '',
  pc.cyan('Examples:'),
  '  pnpm dev --api --admin            Zero-config local mock (Docker PG + Caddy + API + Admin)',
  '  pnpm dev --all                    Zero-config full stack (API + Admin + Main)',
  '  pnpm dev --api --admin -e env     Start using .env (full passthrough)',
  '  pnpm dev --api --admin -e sit     Local API -> .env.sit.local DB & COS + local Admin',
  '  pnpm dev --main -e pre            Main only -> .env.pre.local API (/api proxy, no Docker)',
].join('\n');

const describeEnvEntryHint = (
  entry: DiscoveredEnvEntry,
  selectedApps: Array<DevAppName>,
): string => {
  if (selectedApps.includes('api')) {
    const dbUrl = nonEmptyEnv(entry.vars.DATABASE_URL);
    if (dbUrl === undefined) {
      return `${entry.fileName} · missing DATABASE_URL`;
    }
    const dbScope = isLocalDatabaseUrl(dbUrl) ? 'local' : 'remote';
    const driver = nonEmptyEnv(entry.vars.STORAGE_DRIVER);
    const storageHint = driver ? ` · storage:${driver}` : '';
    return `${entry.fileName} · db ${redactUrlHost(dbUrl)} (${dbScope})${storageHint}`;
  }

  const urls: Array<string> = [];
  const missingKeys: Array<string> = [];
  if (selectedApps.includes('admin')) {
    const adminUrl = nonEmptyEnv(entry.vars.VITE_API_BASE_URL);
    if (adminUrl !== undefined) {
      if (!urls.includes(adminUrl)) urls.push(adminUrl);
    } else {
      missingKeys.push('VITE_API_BASE_URL');
    }
  }
  if (selectedApps.includes('main')) {
    const mainUrl = nonEmptyEnv(entry.vars.NUXT_PUBLIC_API_BASE_URL);
    if (mainUrl !== undefined) {
      if (!urls.includes(mainUrl)) urls.push(mainUrl);
    } else {
      missingKeys.push('NUXT_PUBLIC_API_BASE_URL');
    }
  }

  if (missingKeys.length > 0) {
    return `${entry.fileName} · missing ${missingKeys.join(' / ')}`;
  }
  const hasRemote = urls.some((url) => isRemoteHttpUrl(url));
  const targetLabel = urls.join(', ');
  return hasRemote
    ? `${entry.fileName} · /api proxy -> ${targetLabel} (no Docker)`
    : `${entry.fileName} · -> ${targetLabel}`;
};

const promptInteractiveOptions = async (
  preset?: Partial<ParsedDevCliOptions>,
): Promise<ParsedDevCliOptions | null> => {
  const savedState = loadDevPromptState(REPO_ROOT);
  const presetEnv =
    preset?.env !== undefined && isValidDevEnvName(preset.env) ? preset.env : undefined;

  intro(pc.cyan('moelian dev'));

  const appsChoice = await multiselect<DevAppName>({
    message: presetEnv ? `Select apps to start (${presetEnv})` : '1/2 Select apps to start',
    initialValues: savedState.apps,
    required: true,
    options: [
      { value: 'api', label: 'api', hint: 'NestJS backend (:3001)' },
      { value: 'admin', label: 'admin', hint: 'Admin console (:5173)' },
      { value: 'main', label: 'main', hint: 'Public reader site (:3000)' },
    ],
  });
  if (isCancel(appsChoice)) {
    cancel('Cancelled.');
    return null;
  }

  let chosenEnv: DevEnvName;
  if (presetEnv !== undefined) {
    chosenEnv = presetEnv;
  } else {
    const discovered = discoverEnvFiles(REPO_ROOT);
    const hasApi = appsChoice.includes('api');
    const mockHint = hasApi
      ? 'zero-config · Docker PG 17 + Caddy HTTPS + local storage (ignores .env*)'
      : 'zero-config · connect to local API (ignores .env*)';

    const envOptions: Array<{ value: DevEnvName; label: string; hint: string }> = [
      { value: 'mock', label: 'mock', hint: mockHint },
      ...discovered.map((entry) => ({
        value: entry.name,
        label: entry.name,
        hint: describeEnvEntryHint(entry, appsChoice),
      })),
    ];

    const availableValues = new Set(envOptions.map((item) => item.value));
    const initialEnv: DevEnvName = availableValues.has(savedState.env) ? savedState.env : 'mock';

    const envChoice = await select<DevEnvName>({
      message: '2/2 Select environment',
      initialValue: initialEnv,
      options: envOptions,
    });
    if (isCancel(envChoice)) {
      cancel('Cancelled.');
      return null;
    }
    chosenEnv = envChoice;
  }

  saveDevPromptState(REPO_ROOT, { apps: [...appsChoice], env: chosenEnv });

  return {
    api: appsChoice.includes('api'),
    admin: appsChoice.includes('admin'),
    main: appsChoice.includes('main'),
    all: false,
    env: chosenEnv,
    reset: preset?.reset ?? false,
    noGateway: preset?.noGateway ?? false,
    verbose: preset?.verbose ?? false,
  };
};

const runDevFlow = async (options: ParsedDevCliOptions): Promise<void> => {
  const plan = resolveTargetPlan(options);
  const runtime = await detectRuntime();

  if (existsSync(resolve(REPO_ROOT, '.env.local'))) {
    log.warn(
      '.env.local is not auto-discovered; use .env (-e env) or .env.<name>.local (-e <name>).',
    );
  }

  const envFileName = resolveEnvFileName(plan.env);
  const envFileVars =
    envFileName === null ? null : loadEnvFileIfExists(resolve(REPO_ROOT, envFileName));

  const profile = resolveDevProfile({
    repoRoot: REPO_ROOT,
    plan,
    containerRuntime: runtime.containerRuntime,
    orbstackHttpsEnabled: runtime.orbstackHttpsEnabled,
    noGateway: options.noGateway,
    envFileVars,
  });

  await ensureDevInfrastructure(profile, runtime);
  await runDevProcesses(profile);
};

const downCommand = defineCommand({
  meta: {
    name: 'down',
    description: 'Stop local dev containers (postgres, redis, gateway)',
  },
  async run() {
    await stopDevInfrastructure(REPO_ROOT);
    outro('Done.');
  },
});

const doctorCommand = defineCommand({
  meta: {
    name: 'doctor',
    description: 'Check local dev environment readiness',
  },
  async run() {
    await runDevDoctor(REPO_ROOT);
  },
});

const mainCommand = defineCommand({
  meta: {
    name: 'dev',
    description: 'Moelian local dev orchestrator',
  },
  args: {
    api: { type: 'boolean', default: false },
    admin: { type: 'boolean', default: false },
    main: { type: 'boolean', default: false },
    all: { type: 'boolean', default: false },
    env: { type: 'string', default: 'mock' },
    reset: { type: 'boolean', default: false },
    'skip-gateway': { type: 'boolean', default: false },
    verbose: { type: 'boolean', default: false },
  },
  subCommands: {
    down: downCommand,
    doctor: doctorCommand,
  },
  async run({ args }) {
    const firstSub = args._[0];
    if (firstSub === 'down' || firstSub === 'doctor') {
      return;
    }

    const hasApps = args.api || args.admin || args.main || args.all;
    if (!hasApps && process.stdin.isTTY && process.stdout.isTTY) {
      const normalizedEnv = args.env.trim().toLowerCase();
      if (!isValidDevEnvName(normalizedEnv)) {
        throw new DevCliError(
          `Invalid --env value: "${args.env}" (expected lowercase letters, digits, or hyphens)`,
        );
      }
      const interactive = await promptInteractiveOptions({
        env: normalizedEnv,
        reset: args.reset,
        noGateway: args['skip-gateway'],
        verbose: args.verbose,
      });
      if (interactive !== null) {
        await runDevFlow(interactive);
      }
      return;
    }

    await runDevFlow({
      api: args.api,
      admin: args.admin,
      main: args.main,
      all: args.all,
      env: args.env,
      reset: args.reset,
      noGateway: args['skip-gateway'],
      verbose: args.verbose,
    });
  },
});

const rawArgv = process.argv.slice(2);
const isSubcommand = rawArgv[0] === 'down' || rawArgv[0] === 'doctor';
if (rawArgv.length === 0) {
  if (process.stdin.isTTY && process.stdout.isTTY) {
    try {
      const interactive = await promptInteractiveOptions();
      if (interactive !== null) {
        await runDevFlow(interactive);
      }
    } catch (error: unknown) {
      log.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  } else {
    process.stdout.write(`${HELP_TEXT}\n`);
  }
} else if (!isSubcommand && (rawArgv.includes('--help') || rawArgv.includes('-h'))) {
  process.stdout.write(`${HELP_TEXT}\n`);
} else {
  try {
    const normalized = normalizeDevArgv(rawArgv);
    const hasApps = hasExplicitAppFlags(normalized);
    if (!isSubcommand && !hasApps && !(process.stdin.isTTY && process.stdout.isTTY)) {
      throw new DevCliError('No app selected (pass --api, --admin, --main, or --all)');
    }
    await runCommand(mainCommand, {
      rawArgs: normalized,
    });
  } catch (error: unknown) {
    if (error instanceof DevCliError) {
      log.error(error.message);
    } else {
      log.error(error instanceof Error ? error.message : String(error));
    }
    process.exitCode = 1;
  }
}
