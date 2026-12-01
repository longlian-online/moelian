import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

interface WorkspacePrepareTarget {
  workspaceDir: string;
  requiredFiles: ReadonlyArray<string>;
  packageName: string;
  binName: string;
  args: ReadonlyArray<string>;
  env?: Record<string, string>;
}

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readBinEntry = (manifestPath: string, binName: string): string | null => {
  const parsed: unknown = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (!isRecord(parsed)) {
    return null;
  }

  const { bin } = parsed;
  if (typeof bin === 'string') {
    return bin.length > 0 ? bin : null;
  }
  if (!isRecord(bin)) {
    return null;
  }

  const entry = bin[binName];
  return typeof entry === 'string' && entry.length > 0 ? entry : null;
};

const runWorkspacePrepare = (target: WorkspacePrepareTarget): void => {
  const workspaceRoot = resolve(REPO_ROOT, target.workspaceDir);
  // Docker 分层缓存仅拷贝 manifest 时跳过，避免在源码尚未拷入前阻断 pnpm install。
  if (!target.requiredFiles.every((file) => existsSync(resolve(workspaceRoot, file)))) {
    return;
  }

  const pkgDir = resolve(workspaceRoot, 'node_modules', target.packageName);
  const manifestPath = resolve(pkgDir, 'package.json');
  if (!existsSync(manifestPath)) {
    return;
  }

  const relativeBin = readBinEntry(manifestPath, target.binName);
  if (!relativeBin) {
    throw new Error(
      `无法在 ${target.packageName}/package.json 中解析可执行入口 "${target.binName}"`,
    );
  }

  const binPath = resolve(pkgDir, relativeBin);
  execFileSync(process.execPath, [binPath, ...target.args], {
    cwd: workspaceRoot,
    stdio: 'inherit',
    env: target.env ? { ...process.env, ...target.env } : process.env,
  });
};

export const prepareDb = (): void => {
  runWorkspacePrepare({
    workspaceDir: 'packages/db',
    requiredFiles: ['prisma/schema.prisma', 'prisma.config.mts'],
    packageName: 'prisma',
    binName: 'prisma',
    args: ['generate'],
    env: {
      CHECKPOINT_DISABLE: '1',
      PRISMA_HIDE_UPDATE_MESSAGE: '1',
    },
  });
};

export const prepareMain = (): void => {
  runWorkspacePrepare({
    workspaceDir: 'apps/main',
    requiredFiles: ['nuxt.config.ts'],
    packageName: 'nuxt',
    binName: 'nuxt',
    args: ['prepare'],
    env: {
      NUXT_TELEMETRY_DISABLED: '1',
    },
  });
};
