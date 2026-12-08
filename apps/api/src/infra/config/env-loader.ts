import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const findPackageRoot = (startDir: string): string | undefined => {
  let current = resolve(startDir);
  for (;;) {
    if (existsSync(join(current, 'package.json'))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
};

export const resolveRepoRoot = (moduleUrl: string = import.meta.url): string | undefined => {
  const apiRoot = findPackageRoot(dirname(fileURLToPath(moduleUrl)));
  return apiRoot ? resolve(apiRoot, '../..') : undefined;
};

/**
 * 兼容源码与 tsdown dist 路径深度，先定位 apps/api 包根再依次构造包内与仓库根 .env 路径，
 * 避免产物运行期跳过 apps/api/.env 或越界读取仓库外目录。
 */
export const resolveLocalEnvCandidates = (
  moduleUrl: string = import.meta.url,
): ReadonlyArray<string> => {
  const apiRoot = findPackageRoot(dirname(fileURLToPath(moduleUrl)));
  if (!apiRoot) {
    return [];
  }
  return [join(apiRoot, '.env'), resolve(apiRoot, '../..', '.env')];
};

/**
 * 依赖 Node loadEnvFile 不覆盖已有变量的特性，按 process.env > apps/api/.env > ../../.env 顺序加载；
 * 测试环境跳过本地 .env 以隔离本机配置。
 */
export const loadLocalEnv = (moduleUrl: string = import.meta.url): void => {
  if (process.env.NODE_ENV === 'test' || process.env.MOELIAN_SKIP_DOTENV === 'true') {
    return;
  }

  for (const envPath of resolveLocalEnvCandidates(moduleUrl)) {
    try {
      process.loadEnvFile(envPath);
    } catch (error: unknown) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        continue;
      }
      throw error;
    }
  }
};
