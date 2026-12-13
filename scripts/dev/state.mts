import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { DEV_APP_ORDER, isValidDevEnvName } from './profile.mts';
import type { DevAppName, DevEnvName } from './profile.mts';

export interface DevPromptState {
  apps: Array<DevAppName>;
  env: DevEnvName;
}

const DEFAULT_PROMPT_STATE: DevPromptState = {
  apps: ['api', 'admin'],
  env: 'mock',
};

const resolveStateFilePath = (repoRoot: string): string =>
  resolve(repoRoot, '.local', 'dev-state.json');

const isDevAppName = (value: unknown): value is DevAppName =>
  value === 'api' || value === 'admin' || value === 'main';

export const parseDevPromptState = (raw: unknown): DevPromptState => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { apps: [...DEFAULT_PROMPT_STATE.apps], env: DEFAULT_PROMPT_STATE.env };
  }
  const rawApps: unknown = Reflect.get(raw, 'apps');
  const rawEnv: unknown = Reflect.get(raw, 'env');

  const apps = Array.isArray(rawApps)
    ? DEV_APP_ORDER.filter((app) => rawApps.some((item) => isDevAppName(item) && item === app))
    : [];
  const env =
    typeof rawEnv === 'string' && isValidDevEnvName(rawEnv) ? rawEnv : DEFAULT_PROMPT_STATE.env;

  return {
    apps: apps.length > 0 ? apps : [...DEFAULT_PROMPT_STATE.apps],
    env,
  };
};

export const loadDevPromptState = (repoRoot: string): DevPromptState => {
  const filePath = resolveStateFilePath(repoRoot);
  if (!existsSync(filePath)) {
    return { apps: [...DEFAULT_PROMPT_STATE.apps], env: DEFAULT_PROMPT_STATE.env };
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'));
    return parseDevPromptState(parsed);
  } catch {
    return { apps: [...DEFAULT_PROMPT_STATE.apps], env: DEFAULT_PROMPT_STATE.env };
  }
};

export const saveDevPromptState = (repoRoot: string, state: DevPromptState): void => {
  const filePath = resolveStateFilePath(repoRoot);
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  } catch {
    // pass
  }
};
