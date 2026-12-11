import { existsSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import { log, note, spinner } from '@clack/prompts';
import { execa } from 'execa';
import pc from 'picocolors';

import { assertLocalDatabaseUrl } from '@moelian/db/local-guard';

import { loadEnvFileIfExists, resolveLocalStorageDir } from '../local-env.mts';
import { DevCliError, ORBSTACK_DOMAINS, resolveConfiguredPorts } from './profile.mts';
import type { ResolvedDevProfile } from './profile.mts';
import { detectRuntime, isHostnameResolvable, isPortInUse } from './runtime.mts';
import type { RuntimeProbeResult } from './runtime.mts';

const formatOk = (text: string): string => `${pc.green('✓')} ${text}`;
const formatWarn = (text: string): string => `${pc.yellow('!')} ${text}`;
const formatInfo = (text: string): string => `${pc.cyan('·')} ${text}`;

const commandFailureDetail = (stderr: string, stdout: string, fallback = ''): string => {
  const errText = stderr.trim();
  if (errText.length > 0) return errText;
  const outText = stdout.trim();
  return outText.length > 0 ? outText : fallback;
};

const formatNoDockerGuidance = (): string =>
  [
    'Docker engine is not running. Choose one option:',
    '',
    `  1. ${pc.cyan('OrbStack (recommended)')} - PG 17 + HTTPS *.moelian.orb.local`,
    `     ${pc.dim('brew install --cask orbstack')}`,
    `  2. ${pc.cyan('Existing local PostgreSQL')} - set DATABASE_URL in .env.local`,
    `     ${pc.dim('DATABASE_URL="postgresql://user:pass@127.0.0.1:5432/moelian?schema=public"')}`,
    `  3. ${pc.cyan('Remote SIT API (no Docker)')} - configure .env.sit.local`,
    `     ${pc.dim('cp .env.sit.example .env.sit.local && pnpm dev --admin --api sit')}`,
  ].join('\n');

export const ensureDevInfrastructure = async (
  profile: ResolvedDevProfile,
  runtime: RuntimeProbeResult,
): Promise<void> => {
  if (profile.needsDockerPostgres && !runtime.dockerAvailable) {
    note(formatNoDockerGuidance(), 'Docker not running');
    throw new DevCliError('Start Docker / OrbStack, or configure .env.local / .env.sit.local');
  }

  const servicesToStart: Array<string> = [];
  if (profile.needsDockerPostgres) servicesToStart.push('postgres');
  if (profile.useGateway) servicesToStart.push('gateway');

  if (servicesToStart.length > 0 && !runtime.composeAvailable) {
    throw new DevCliError('Docker Compose plugin not found');
  }

  if (servicesToStart.length > 0) {
    const spin = spinner();
    const label =
      profile.needsDockerPostgres && profile.useGateway
        ? 'Starting PostgreSQL 17 + gateway...'
        : profile.useGateway
          ? 'Starting OrbStack gateway...'
          : 'Starting PostgreSQL 17...';
    spin.start(label);

    const composeArgs = profile.useGateway
      ? ['compose', '--profile', 'orbstack', 'up', '-d', '--wait', ...servicesToStart]
      : ['compose', 'up', '-d', '--wait', ...servicesToStart];

    const upResult = await execa('docker', composeArgs, {
      cwd: profile.repoRoot,
      env: {
        ...process.env,
        MOELIAN_DB_PORT: String(profile.ports.db),
        API_PORT: String(profile.ports.api),
        ADMIN_PORT: String(profile.ports.admin),
        MAIN_PORT: String(profile.ports.main),
      },
      reject: false,
    });

    if (upResult.exitCode !== 0) {
      spin.error('Container startup failed');
      const detail = commandFailureDetail(upResult.stderr, upResult.stdout);
      throw new DevCliError(`docker compose failed:\n${detail}`);
    }
    spin.stop(
      profile.needsDockerPostgres && profile.useGateway
        ? 'Containers ready (postgres, gateway)'
        : profile.useGateway
          ? 'Gateway ready'
          : 'PostgreSQL ready',
    );
  }

  if (profile.plan.needsLocalDb) {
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
    const seedRes = await execa('node', seedArgs, {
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
  }
};

export const stopDevInfrastructure = async (repoRoot: string): Promise<void> => {
  const spin = spinner();
  spin.start('Stopping containers (postgres, gateway)...');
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

export const runDevDoctor = async (repoRoot: string): Promise<void> => {
  const localOverrides = loadEnvFileIfExists(resolve(repoRoot, '.env.local')) ?? {};
  const ports = resolveConfiguredPorts(localOverrides);
  const storageDir = resolveLocalStorageDir(repoRoot, localOverrides);
  const storageLabel = relative(repoRoot, storageDir) || '.';
  const apiHost = new URL(ORBSTACK_DOMAINS.api).hostname;

  const runtime = await detectRuntime();
  const [apiBusy, adminBusy, mainBusy, dbBusy, orbApiDns] = await Promise.all([
    isPortInUse(ports.api),
    isPortInUse(ports.admin),
    isPortInUse(ports.main),
    isPortInUse(ports.db),
    isHostnameResolvable(apiHost),
  ]);

  const lines = [
    formatOk(`Node       ${runtime.nodeVersion}`),
    runtime.pnpmVersion
      ? formatOk(`pnpm       ${runtime.pnpmVersion}`)
      : formatWarn('pnpm       not found'),
    runtime.containerRuntime === 'orbstack'
      ? formatOk(
          `Runtime    OrbStack (HTTPS ${runtime.orbstackHttpsEnabled ? 'on' : 'off; run: orb config set network.https true'})`,
        )
      : runtime.containerRuntime === 'docker'
        ? formatWarn('Runtime    Docker (localhost fallback)')
        : formatWarn('Runtime    none (Docker not running)'),
    runtime.composeAvailable
      ? formatOk('Compose    available')
      : formatWarn('Compose    unavailable'),
    formatInfo(
      `Ports      api:${ports.api} ${apiBusy ? 'busy' : 'free'} · admin:${ports.admin} ${adminBusy ? 'busy' : 'free'} · main:${ports.main} ${mainBusy ? 'busy' : 'free'} · pg:${ports.db} ${dbBusy ? 'up' : 'down'}`,
    ),
    formatInfo(
      `Env files  .env.local(${existsSync(resolve(repoRoot, '.env.local')) ? 'present' : 'absent'}) · .env.sit.local(${existsSync(resolve(repoRoot, '.env.sit.local')) ? 'present' : 'absent'})`,
    ),
    formatInfo(
      `Storage    ${storageLabel}(${existsSync(storageDir) ? 'ready' : 'not initialized'})`,
    ),
    ...(runtime.containerRuntime === 'orbstack'
      ? [formatInfo(`DNS        ${apiHost}(${orbApiDns ? 'resolved' : 'pending gateway'})`)]
      : []),
  ];

  note(lines.join('\n'), 'moelian dev doctor');
  if (runtime.containerRuntime === 'none') {
    log.info('Tip: install OrbStack (brew install --cask orbstack) for local PG + HTTPS domains.');
  }
};
