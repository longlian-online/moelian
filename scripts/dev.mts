import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { cancel, intro, isCancel, log, outro, select } from '@clack/prompts';
import { defineCommand, runCommand } from 'citty';
import pc from 'picocolors';

import { ensureDevInfrastructure, runDevDoctor, stopDevInfrastructure } from './dev/infra.mts';
import {
  DevCliError,
  normalizeDevArgv,
  resolveDevProfile,
  resolveTargetPlan,
} from './dev/profile.mts';
import type { DevEnvName, ParsedDevCliOptions } from './dev/profile.mts';
import { runDevProcesses } from './dev/runner.mts';
import { detectRuntime } from './dev/runtime.mts';
import { loadEnvFileIfExists } from './local-env.mts';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const HELP_TEXT = [
  pc.bold('moelian dev'),
  '',
  pc.cyan('Usage:'),
  '  pnpm dev [options]',
  '  pnpm dev doctor',
  '  pnpm dev down',
  '',
  pc.cyan('Examples:'),
  '  pnpm dev --admin              Local stack (PG 17, seed, local storage, API, Admin)',
  '  pnpm dev --admin --env sit    Local API + Admin against SIT DB & COS',
  '  pnpm dev --admin --api sit    Local Admin proxied to remote SIT API (no Docker)',
  '  pnpm dev --api                Local API only',
  '  pnpm dev --admin --reset      Reset local dev seed before starting',
  '  pnpm dev --admin --no-gateway Disable OrbStack HTTPS gateway (localhost fallback)',
  '',
  pc.cyan('Options:'),
  '  --admin                       Start @moelian/admin (auto-starts local API)',
  '  --api [local|sit]             Start local API, or proxy to SIT API with "sit"',
  '  --main                        Start @moelian/main (phase 4)',
  '  --no-api                      Skip starting local API',
  '  --env <local|sit>             Target environment (default: local)',
  '  --reset                       Reset local dev seed before starting (local only)',
  '  --no-gateway                  Disable OrbStack Caddy gateway (localhost fallback)',
  '  --verbose                     Enable API debug logging',
  '  -h, --help                    Show help',
].join('\n');

const promptInteractiveOptions = async (): Promise<ParsedDevCliOptions | null> => {
  intro(pc.cyan('moelian dev'));

  const targetChoice = await select({
    message: 'Select target',
    options: [
      { value: 'admin', label: 'Admin + API', hint: 'default' },
      { value: 'api', label: 'API only' },
      {
        value: 'admin-sit-api',
        label: 'Admin -> remote SIT API',
        hint: 'Vite /api proxy, no Docker',
      },
      { value: 'all', label: 'All (Admin + Main + API)' },
    ],
  });
  if (isCancel(targetChoice)) {
    cancel('Cancelled.');
    return null;
  }

  if (targetChoice === 'admin-sit-api') {
    return {
      admin: true,
      api: false,
      main: false,
      apiTarget: 'sit',
      noApi: false,
      env: 'local',
      reset: false,
      noGateway: false,
      verbose: false,
    };
  }

  const envChoice = await select({
    message: 'Select environment',
    options: [
      { value: 'local', label: 'local', hint: 'Docker PG 17 + local storage' },
      { value: 'sit', label: 'sit', hint: '.env.sit.local -> remote DB & COS' },
    ],
  });
  if (isCancel(envChoice)) {
    cancel('Cancelled.');
    return null;
  }

  const env: DevEnvName = envChoice === 'sit' ? 'sit' : 'local';
  return {
    admin: targetChoice === 'admin' || targetChoice === 'all',
    api: targetChoice === 'api',
    main: targetChoice === 'all',
    noApi: false,
    env,
    reset: false,
    noGateway: false,
    verbose: false,
  };
};

const runDevFlow = async (options: ParsedDevCliOptions): Promise<void> => {
  const plan = resolveTargetPlan(options);
  const runtime = await detectRuntime();

  const localEnvOverrides = loadEnvFileIfExists(resolve(REPO_ROOT, '.env.local'));
  const sitEnvVars = loadEnvFileIfExists(resolve(REPO_ROOT, '.env.sit.local'));

  const profile = resolveDevProfile({
    repoRoot: REPO_ROOT,
    plan,
    containerRuntime: runtime.containerRuntime,
    orbstackHttpsEnabled: runtime.orbstackHttpsEnabled,
    noGateway: options.noGateway,
    localEnvOverrides,
    sitEnvVars,
  });

  await ensureDevInfrastructure(profile, runtime);
  await runDevProcesses(profile);
};

const downCommand = defineCommand({
  meta: {
    name: 'down',
    description: 'Stop local dev containers (postgres, gateway)',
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
    admin: { type: 'boolean', default: false },
    'api-app': { type: 'boolean', default: false },
    'api-target': { type: 'string' },
    main: { type: 'boolean', default: false },
    'skip-api': { type: 'boolean', default: false },
    env: { type: 'string', default: 'local' },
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

    await runDevFlow({
      admin: args.admin,
      api: args['api-app'],
      main: args.main,
      apiTarget: args['api-target'],
      noApi: args['skip-api'],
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
    await runCommand(mainCommand, {
      rawArgs: normalizeDevArgv(rawArgv),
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
