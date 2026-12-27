import { existsSync, lstatSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { log, note, spinner } from '@clack/prompts';
import { execa } from 'execa';
import pc from 'picocolors';

import type { DbClient } from '@moelian/db';
import { assertLocalDatabaseUrl } from '@moelian/db/local-guard';

import type { WorkSearchBackfillReport } from '../backfill/work-search.mts';
import { loadEnvFileIfExists, resolveLocalStorageDir } from '../local-env.mts';
import {
  DevCliError,
  discoverEnvFiles,
  ORBSTACK_DOMAINS,
  resolveConfiguredPorts,
} from './profile.mts';
import type { DevPorts, DiscoveredEnvEntry, ResolvedDevProfile } from './profile.mts';
import {
  compareToolchainVersion,
  detectRuntime,
  isHostnameResolvable,
  isPortInUse,
  readExpectedToolchain,
} from './runtime.mts';
import type { ExpectedToolchain, RuntimeProbeResult } from './runtime.mts';

interface DevDoctorPortStatus {
  api: boolean;
  admin: boolean;
  main: boolean;
  db: boolean;
  redis: boolean;
}

export interface DevDoctorReportInput {
  runtime: RuntimeProbeResult;
  expectedToolchain: ExpectedToolchain;
  platform: NodeJS.Platform;
  ports: DevPorts;
  portStatus: DevDoctorPortStatus;
  discoveredEnvs: Array<Pick<DiscoveredEnvEntry, 'name' | 'fileName'>>;
  storageLabel: string;
  storageExists: boolean;
  apiHost: string;
  orbApiDns: boolean;
  hasLegacyEnvLocal: boolean;
  windowsSymlinkBroken?: boolean;
}

export interface DevDoctorReport {
  lines: Array<string>;
  tip: string | null;
}

const formatOk = (text: string): string => `${pc.green('✓')} ${text}`;
const formatWarn = (text: string): string => `${pc.yellow('!')} ${text}`;
const formatInfo = (text: string): string => `${pc.cyan('·')} ${text}`;

const commandFailureDetail = (stderr: string, stdout: string, fallback = ''): string => {
  const errText = stderr.trim();
  if (errText.length > 0) return errText;
  const outText = stdout.trim();
  return outText.length > 0 ? outText : fallback;
};

export const formatNoDockerGuidance = (platform: NodeJS.Platform = process.platform): string => {
  const containerOptionLines =
    platform === 'darwin'
      ? [
          `  1. ${pc.cyan('OrbStack (recommended)')} - PG 17 + HTTPS *.moelian.orb.local`,
          `     ${pc.dim('brew install --cask orbstack')}`,
        ]
      : platform === 'win32'
        ? [
            `  1. ${pc.cyan('Docker Desktop (WSL2 backend)')} - PG 17 + Redis 7 on localhost`,
            `     ${pc.dim('winget install Docker.DockerDesktop  (or https://docs.docker.com/desktop/setup/install/windows-install/)')}`,
          ]
        : [
            `  1. ${pc.cyan('Docker Engine + Compose plugin')} - PG 17 + Redis 7 on localhost`,
            `     ${pc.dim('https://docs.docker.com/engine/install/  (start daemon: sudo systemctl start docker)')}`,
          ];

  const remoteApiCommand =
    platform === 'win32'
      ? 'copy .env.sit.example .env.sit.local  ->  pnpm dev --main -e sit'
      : 'cp .env.sit.example .env.sit.local && pnpm dev --main -e sit';

  return [
    'Docker engine is not running. Choose one option:',
    '',
    ...containerOptionLines,
    `  2. ${pc.cyan('Existing local PostgreSQL')} - set DATABASE_URL in .env and run with -e env`,
    `     ${pc.dim('DATABASE_URL="postgresql://user:pass@127.0.0.1:5432/moelian?schema=public"')}`,
    `  3. ${pc.cyan('Remote API (no Docker)')} - create .env.<name>.local with frontend API URL`,
    `     ${pc.dim(remoteApiCommand)}`,
  ].join('\n');
};

export const formatNoDockerDoctorTip = (platform: NodeJS.Platform = process.platform): string => {
  if (platform === 'darwin') {
    return 'Tip: install OrbStack (brew install --cask orbstack) for local PG + HTTPS domains.';
  }
  if (platform === 'win32') {
    return 'Tip: install Docker Desktop (WSL2 backend) for local PG + Redis, or use a remote API via .env.<name>.local.';
  }
  return 'Tip: install and start Docker Engine + Compose plugin for local PG + Redis, or use a remote API via .env.<name>.local.';
};

export const formatComposeFailureGuidance = (): string =>
  [
    'If image pull failed due to network or registry restrictions:',
    '  1. Configure a Docker registry mirror or HTTP/HTTPS proxy in Docker / OrbStack, then retry.',
    '  2. For frontend-only work without Docker, point .env.<name>.local to a remote API:',
    `     ${pc.dim('pnpm dev --main -e <name>  (or --admin)')}`,
  ].join('\n');

/**
 * 本地自动迁移后同步作品检索派生列：仅允许本地数据库连接，复用共享幂等回填逻辑，
 * 避免已有开发库执行迁移且 Seed 跳过时存量作品检索列保持空串。
 */
export const syncLocalWorkSearchFields = async (
  databaseUrl: string,
  createClient?: (connectionString: string) => DbClient,
): Promise<WorkSearchBackfillReport> => {
  const localDbUrl = assertLocalDatabaseUrl(databaseUrl, 'auto migrate work search backfill');
  const { backfillWorkSearchFields } = await import('../backfill/work-search.mts');
  const db =
    createClient !== undefined
      ? createClient(localDbUrl)
      : (await import('@moelian/db')).createPrismaClient({ connectionString: localDbUrl });

  try {
    return await backfillWorkSearchFields(db);
  } finally {
    await db.$disconnect();
  }
};

export const ensureDevInfrastructure = async (
  profile: ResolvedDevProfile,
  runtime: RuntimeProbeResult,
): Promise<void> => {
  const needsDockerContainers = profile.needsDockerPostgres || profile.needsDockerRedis;
  if (needsDockerContainers && !runtime.dockerAvailable) {
    note(formatNoDockerGuidance(), 'Docker not running');
    throw new DevCliError('Start Docker / OrbStack, or configure .env / .env.<name>.local');
  }

  const servicesToStart: Array<string> = [];
  if (profile.needsDockerPostgres) servicesToStart.push('postgres');
  if (profile.needsDockerRedis) servicesToStart.push('redis');
  if (profile.useGateway) servicesToStart.push('gateway');

  if (servicesToStart.length > 0 && !runtime.composeAvailable) {
    throw new DevCliError('Docker Compose plugin not found');
  }

  if (servicesToStart.length > 0) {
    const spin = spinner();
    spin.start(`Starting containers (${servicesToStart.join(', ')})...`);

    const composeArgs = profile.useGateway
      ? ['compose', '--profile', 'orbstack', 'up', '-d', '--wait', ...servicesToStart]
      : ['compose', 'up', '-d', '--wait', ...servicesToStart];

    const upResult = await execa('docker', composeArgs, {
      cwd: profile.repoRoot,
      env: {
        ...process.env,
        MOELIAN_DB_PORT: String(profile.ports.db),
        MOELIAN_REDIS_PORT: String(profile.ports.redis),
        API_PORT: String(profile.ports.api),
        ADMIN_PORT: String(profile.ports.admin),
        MAIN_PORT: String(profile.ports.main),
      },
      reject: false,
    });

    if (upResult.exitCode !== 0) {
      spin.error('Container startup failed');
      const detail = commandFailureDetail(upResult.stderr, upResult.stdout);
      note(formatComposeFailureGuidance(), 'Container startup troubleshooting');
      throw new DevCliError(`docker compose failed:\n${detail}`);
    }
    spin.stop(`Containers ready (${servicesToStart.join(', ')})`);
  }

  if (profile.canAutoMigrateAndSeed) {
    const localDbUrl = assertLocalDatabaseUrl(profile.databaseUrl, 'auto migrate & dev seed');

    const migrateSpin = spinner();
    migrateSpin.start('Applying database migrations...');
    const migrateRes = await execa('pnpm', ['-F', '@moelian/db', 'migrate:deploy'], {
      cwd: profile.repoRoot,
      env: {
        ...process.env,
        DATABASE_URL: localDbUrl,
      },
      reject: false,
    });
    if (migrateRes.exitCode !== 0) {
      migrateSpin.error('Migration failed');
      const detail = commandFailureDetail(migrateRes.stderr, migrateRes.stdout);
      throw new DevCliError(`prisma migrate deploy failed:\n${detail}`);
    }
    migrateSpin.stop('Migrations up to date');

    const seedArgs = profile.plan.reset ? ['scripts/seed.mts', '--reset'] : ['scripts/seed.mts'];
    const seedSpin = spinner();
    seedSpin.start(
      profile.plan.reset ? 'Resetting local dev seed...' : 'Checking local dev seed...',
    );
    const seedRes = await execa(process.execPath, seedArgs, {
      cwd: profile.repoRoot,
      env: {
        ...process.env,
        DATABASE_URL: localDbUrl,
        LOCAL_STORAGE_DIR: profile.localStorageDir,
      },
      reject: false,
    });
    if (seedRes.exitCode !== 0) {
      seedSpin.error('Seed failed');
      const detail = commandFailureDetail(seedRes.stderr, seedRes.stdout);
      throw new DevCliError(`Seed failed:\n${detail}`);
    }
    const firstLine = seedRes.stdout.trim().split('\n')[0] ?? 'Seed ready';
    seedSpin.stop(firstLine);

    const backfillSpin = spinner();
    backfillSpin.start('Syncing local work search index...');
    try {
      const report = await syncLocalWorkSearchFields(localDbUrl);
      backfillSpin.stop(
        report.updated > 0
          ? `Work search index backfilled (${report.updated}/${report.scanned} works)`
          : 'Work search index up to date',
      );
    } catch (error: unknown) {
      backfillSpin.error('Work search backfill failed');
      const detail = error instanceof Error ? error.message : String(error);
      throw new DevCliError(`Work search backfill failed:\n${detail}`);
    }
  }
};

export const stopDevInfrastructure = async (repoRoot: string): Promise<void> => {
  const spin = spinner();
  spin.start('Stopping containers (postgres, redis, gateway)...');
  const result = await execa('docker', ['compose', '--profile', 'orbstack', 'down'], {
    cwd: repoRoot,
    reject: false,
  });
  if (result.exitCode !== 0) {
    spin.error('Failed to stop containers');
    throw new DevCliError(
      commandFailureDetail(result.stderr, result.stdout, 'docker compose down failed'),
    );
  }
  spin.stop('Containers stopped');
};

const formatNodeDoctorLine = (actual: string, expected: string | null): string => {
  const status = compareToolchainVersion(actual, expected);
  if (status === 'match') {
    return formatOk(`Node       ${actual} (matches .node-version)`);
  }
  if (status === 'mismatch' && expected !== null) {
    return formatWarn(`Node       ${actual} (expected ${expected} from .node-version)`);
  }
  return formatOk(`Node       ${actual}`);
};

const formatPnpmDoctorLine = (actual: string | null, expected: string | null): string => {
  const status = compareToolchainVersion(actual, expected);
  if (status === 'missing') {
    return formatWarn(
      expected !== null
        ? `pnpm       not found (expected ${expected} from packageManager)`
        : 'pnpm       not found',
    );
  }
  if (status === 'match' && actual !== null) {
    return formatOk(`pnpm       ${actual} (matches packageManager)`);
  }
  if (status === 'mismatch' && actual !== null && expected !== null) {
    return formatWarn(`pnpm       ${actual} (expected ${expected} from packageManager)`);
  }
  return formatOk(`pnpm       ${actual ?? 'unknown'}`);
};

const formatRuntimeDoctorLine = (
  runtime: RuntimeProbeResult,
  platform: NodeJS.Platform,
): string => {
  if (runtime.containerRuntime === 'orbstack') {
    return formatOk(
      `Runtime    OrbStack (HTTPS ${runtime.orbstackHttpsEnabled ? 'on' : 'off; run: orb config set network.https true'})`,
    );
  }
  if (runtime.containerRuntime === 'docker') {
    return platform === 'darwin'
      ? formatWarn('Runtime    Docker (localhost fallback)')
      : formatOk('Runtime    Docker (localhost)');
  }
  return formatWarn('Runtime    none (Docker not running)');
};

export const buildDevDoctorReport = (input: DevDoctorReportInput): DevDoctorReport => {
  const { runtime, expectedToolchain, platform, ports, portStatus } = input;
  const envListLabel =
    input.discoveredEnvs.length > 0
      ? input.discoveredEnvs.map((entry) => `${entry.name}(${entry.fileName})`).join(' · ')
      : 'none (mock zero-config ready)';

  const lines = [
    formatNodeDoctorLine(runtime.nodeVersion, expectedToolchain.nodeVersion),
    formatPnpmDoctorLine(runtime.pnpmVersion, expectedToolchain.pnpmVersion),
    formatRuntimeDoctorLine(runtime, platform),
    runtime.composeAvailable
      ? formatOk('Compose    available')
      : formatWarn('Compose    unavailable'),
    formatInfo(
      `Ports      api:${ports.api} ${portStatus.api ? 'busy' : 'free'} · admin:${ports.admin} ${portStatus.admin ? 'busy' : 'free'} · main:${ports.main} ${portStatus.main ? 'busy' : 'free'} · pg:${ports.db} ${portStatus.db ? 'up' : 'down'} · redis:${ports.redis} ${portStatus.redis ? 'up' : 'down'}`,
    ),
    formatInfo(`Envs       mock (built-in) · ${envListLabel}`),
    formatInfo(
      `Storage    ${input.storageLabel}(${input.storageExists ? 'ready' : 'not initialized'})`,
    ),
    ...(runtime.containerRuntime === 'orbstack'
      ? [
          formatInfo(
            `DNS        ${input.apiHost}(${input.orbApiDns ? 'resolved' : 'pending gateway'})`,
          ),
        ]
      : []),
    ...(platform === 'win32' && input.windowsSymlinkBroken
      ? [
          formatWarn(
            'Symlinks   CLAUDE.md is not a symlink (enable Windows Developer Mode & git config core.symlinks true)',
          ),
        ]
      : []),
    ...(input.hasLegacyEnvLocal
      ? [
          formatWarn(
            'Legacy     .env.local is not auto-discovered; move overrides to .env or .env.<name>.local',
          ),
        ]
      : []),
  ];

  return {
    lines,
    tip: runtime.containerRuntime === 'none' ? formatNoDockerDoctorTip(platform) : null,
  };
};

const isWindowsClaudeSymlinkBroken = (repoRoot: string): boolean => {
  if (process.platform !== 'win32') {
    return false;
  }
  try {
    return !lstatSync(resolve(repoRoot, 'CLAUDE.md')).isSymbolicLink();
  } catch {
    return false;
  }
};

export const runDevDoctor = async (repoRoot: string): Promise<void> => {
  const envVars = loadEnvFileIfExists(resolve(repoRoot, '.env')) ?? {};
  const discoveredEnvs = discoverEnvFiles(repoRoot);
  const ports = resolveConfiguredPorts(envVars);
  const storageDir = resolveLocalStorageDir(repoRoot, envVars);
  const storageLabel = relative(repoRoot, storageDir) || '.';
  const apiHost = new URL(ORBSTACK_DOMAINS.api).hostname;
  const hasLegacyEnvLocal = existsSync(resolve(repoRoot, '.env.local'));
  const expectedToolchain = readExpectedToolchain(repoRoot);

  const runtime = await detectRuntime();
  const [apiBusy, adminBusy, mainBusy, dbBusy, redisBusy, orbApiDns] = await Promise.all([
    isPortInUse(ports.api),
    isPortInUse(ports.admin),
    isPortInUse(ports.main),
    isPortInUse(ports.db),
    isPortInUse(ports.redis),
    isHostnameResolvable(apiHost),
  ]);

  const report = buildDevDoctorReport({
    runtime,
    expectedToolchain,
    platform: process.platform,
    ports,
    portStatus: {
      api: apiBusy,
      admin: adminBusy,
      main: mainBusy,
      db: dbBusy,
      redis: redisBusy,
    },
    discoveredEnvs,
    storageLabel,
    storageExists: existsSync(storageDir),
    apiHost,
    orbApiDns,
    hasLegacyEnvLocal,
    windowsSymlinkBroken: isWindowsClaudeSymlinkBroken(repoRoot),
  });

  note(report.lines.join('\n'), 'moelian dev doctor');
  if (report.tip !== null) {
    log.info(report.tip);
  }
};
