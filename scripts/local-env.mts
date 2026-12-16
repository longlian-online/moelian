import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

export const nonEmptyEnv = (raw: string | undefined): string | undefined => {
  const trimmed = raw?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
};

export const parseDotEnvText = (content: string): Record<string, string> => {
  const parsed = parseEnv(content);
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result;
};

export const loadEnvFileIfExists = (filePath: string): Record<string, string> | null => {
  if (!existsSync(filePath)) {
    return null;
  }
  return parseDotEnvText(readFileSync(filePath, 'utf8'));
};

export const resolveLocalStorageDir = (
  repoRoot: string,
  localOverrides: Record<string, string> = {},
): string => resolve(repoRoot, nonEmptyEnv(localOverrides.LOCAL_STORAGE_DIR) ?? '.local/storage');

export const resolveLocalMailDir = (
  repoRoot: string,
  localOverrides: Record<string, string> = {},
): string => resolve(repoRoot, nonEmptyEnv(localOverrides.MAIL_FILE_DIR) ?? '.local/mail');
