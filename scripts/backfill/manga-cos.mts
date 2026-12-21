import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import COS from 'cos-nodejs-sdk-v5';

import { normalizeStoragePrefix } from '@moelian/upload-engine/core';

import { loadEnvFileIfExists, nonEmptyEnv } from '../local-env.mts';

const COS_LIST_MAX_KEYS = 1000;
const COS_MAX_ATTEMPTS = 3;
const COS_RETRY_BASE_MS = 300;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_SERVER_ERROR_MIN = 500;
const POSITIVE_INT_PATTERN = /^[1-9]\d*$/;

const cosContents = (result: { Contents?: Array<COS.CosObject> }): Array<COS.CosObject> =>
  result.Contents ?? [];

export interface BackfillCosConfig {
  secretId: string;
  secretKey: string;
  bucket: string;
  region: string;
}

export interface BackfillEnv {
  databaseUrl: string;
  cos: BackfillCosConfig;
}

export interface CosDirectoryEntry {
  key: string;
  storageName: string;
  size: number;
}

export interface CosByteRange {
  start: number;
  end: number;
}

export interface CosBackfillClient {
  listDirectoryEntries(prefix: string): Promise<Array<CosDirectoryEntry>>;
  getObjectBytes(key: string, range?: CosByteRange): Promise<Buffer>;
}

const stripLeadingSlash = (key: string): string => (key.startsWith('/') ? key.slice(1) : key);

const readEnvValue = (
  envMap: Record<string, string | undefined>,
  primary: string,
  fallback?: string,
): string | undefined =>
  nonEmptyEnv(envMap[primary]) ??
  (fallback !== undefined ? nonEmptyEnv(envMap[fallback]) : undefined);

export const resolveBackfillEnv = (
  repoRoot: string,
  envFilePath?: string,
  rawEnv: NodeJS.ProcessEnv = process.env,
): BackfillEnv => {
  const skipDotEnv = nonEmptyEnv(rawEnv.MOELIAN_SKIP_DOTENV)?.toLowerCase() === 'true';
  const fileVars =
    envFilePath !== undefined
      ? loadEnvFileIfExists(resolve(envFilePath))
      : skipDotEnv
        ? null
        : loadEnvFileIfExists(resolve(repoRoot, '.env'));

  if (envFilePath !== undefined && fileVars === null) {
    throw new Error(`指定的环境变量文件不存在：${resolve(envFilePath)}`);
  }

  const merged: Record<string, string | undefined> = {
    ...fileVars,
    ...rawEnv,
  };

  const databaseUrl = readEnvValue(merged, 'DATABASE_URL');
  const secretId = readEnvValue(merged, 'COS_SECRET_ID', 'NUXT_STORAGE_COS_SECRET_ID');
  const secretKey = readEnvValue(merged, 'COS_SECRET_KEY', 'NUXT_STORAGE_COS_SECRET_KEY');
  const bucket = readEnvValue(merged, 'COS_BUCKET', 'NUXT_STORAGE_COS_BUCKET');
  const region = readEnvValue(merged, 'COS_REGION', 'NUXT_STORAGE_COS_REGION');

  if (
    databaseUrl === undefined ||
    secretId === undefined ||
    secretKey === undefined ||
    bucket === undefined ||
    region === undefined
  ) {
    const missing: Array<string> = [];
    if (databaseUrl === undefined) missing.push('DATABASE_URL');
    if (secretId === undefined) missing.push('COS_SECRET_ID');
    if (secretKey === undefined) missing.push('COS_SECRET_KEY');
    if (bucket === undefined) missing.push('COS_BUCKET');
    if (region === undefined) missing.push('COS_REGION');
    throw new Error(`缺少必填环境变量：${missing.join('、')}`);
  }

  return {
    databaseUrl,
    cos: {
      secretId,
      secretKey,
      bucket,
      region,
    },
  };
};

const extractStatusCode = (error: unknown): number | undefined => {
  if (typeof error !== 'object' || error === null) return undefined;
  if ('statusCode' in error && typeof error.statusCode === 'number') {
    return error.statusCode;
  }
  return undefined;
};

const isRetryableCosError = (error: unknown): boolean => {
  const status = extractStatusCode(error);
  if (status === undefined) return true;
  return status === HTTP_TOO_MANY_REQUESTS || status >= HTTP_SERVER_ERROR_MIN;
};

const toErrorMessage = (error: unknown, fallback: string): Error => {
  if (error instanceof Error) return error;
  if (typeof error === 'object' && error !== null) {
    const parts: Array<string> = [];
    if ('code' in error && (typeof error.code === 'string' || typeof error.code === 'number')) {
      parts.push(`code=${String(error.code)}`);
    }
    if ('statusCode' in error && typeof error.statusCode === 'number') {
      parts.push(`status=${error.statusCode}`);
    }
    if ('message' in error && typeof error.message === 'string' && error.message.length > 0) {
      parts.push(error.message);
    }
    if (parts.length > 0) {
      return new Error(`${fallback}: ${parts.join(' ')}`, { cause: error });
    }
  }
  return new Error(fallback, { cause: error });
};

const withCosRetry = async <T,>(operation: () => Promise<T>, label: string): Promise<T> => {
  let lastError: unknown;
  for (let attempt = 1; attempt <= COS_MAX_ATTEMPTS; attempt += 1) {
    try {
      // oxlint-disable-next-line eslint/no-await-in-loop -- 重试退避必须按次序串行等待
      return await operation();
    } catch (error: unknown) {
      lastError = error;
      if (attempt >= COS_MAX_ATTEMPTS || !isRetryableCosError(error)) {
        throw toErrorMessage(error, label);
      }
      // oxlint-disable-next-line eslint/no-await-in-loop -- 指数退避后再重试
      await delay(COS_RETRY_BASE_MS * attempt);
    }
  }
  throw toErrorMessage(lastError, label);
};

const toBufferBody = (body: unknown): Buffer => {
  if (Buffer.isBuffer(body)) return body;
  if (typeof body === 'string') return Buffer.from(body, 'binary');
  if (body instanceof Uint8Array) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  }
  throw new Error('COS 返回了无法解析的对象响应体');
};

export const createCosBackfillClient = (config: BackfillCosConfig): CosBackfillClient => {
  const client = new COS({
    SecretId: config.secretId,
    SecretKey: config.secretKey,
  });

  return {
    async listDirectoryEntries(prefix: string): Promise<Array<CosDirectoryEntry>> {
      const normalizedPrefix = normalizeStoragePrefix(stripLeadingSlash(prefix));
      const entries: Array<CosDirectoryEntry> = [];
      let marker = '';

      for (;;) {
        const currentMarker = marker;
        // oxlint-disable-next-line eslint/no-await-in-loop -- COS 分页列举依赖上一页返回的 NextMarker 游标
        const result = await withCosRetry(
          () =>
            client.getBucket({
              Bucket: config.bucket,
              Region: config.region,
              Prefix: normalizedPrefix,
              Marker: currentMarker,
              MaxKeys: COS_LIST_MAX_KEYS,
            }),
          `COS 列举目录失败 (${normalizedPrefix})`,
        );

        for (const item of cosContents(result)) {
          const size = Number(item.Size);
          if (!Number.isFinite(size) || size <= 0) continue;
          if (!item.Key.startsWith(normalizedPrefix)) continue;
          const storageName = item.Key.slice(normalizedPrefix.length);
          if (storageName.length === 0 || storageName.includes('/')) continue;
          entries.push({ key: item.Key, storageName, size });
        }

        const isTruncated: unknown = result.IsTruncated;
        if (isTruncated !== true && isTruncated !== 'true') break;
        const nextMarker = result.NextMarker;
        if (!nextMarker || nextMarker === marker) {
          throw new Error(`COS 分页游标无效 (${normalizedPrefix})`);
        }
        marker = nextMarker;
      }

      return entries.toSorted((left, right) => left.storageName.localeCompare(right.storageName));
    },

    async getObjectBytes(key: string, range?: CosByteRange): Promise<Buffer> {
      const normalizedKey = stripLeadingSlash(key);
      const result = await withCosRetry(
        () =>
          client.getObject({
            Bucket: config.bucket,
            Region: config.region,
            Key: normalizedKey,
            ...(range !== undefined ? { Range: `bytes=${range.start}-${range.end}` } : {}),
          }),
        `COS 读取对象失败 (${normalizedKey})`,
      );
      return toBufferBody(result.Body);
    },
  };
};

export const runWithConcurrency = async <T,>(
  items: ReadonlyArray<T>,
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> => {
  if (items.length === 0) return;
  const workerCount = Math.min(Math.max(1, Math.floor(concurrency)), items.length);
  let cursor = 0;

  const workers = Array.from({ length: workerCount }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      const item = items[index];
      if (item === undefined) return;
      // oxlint-disable-next-line eslint/no-await-in-loop -- 固定并发池内每个 worker 顺序拉取下一个任务
      await worker(item, index);
    }
  });

  await Promise.all(workers);
};

export const parsePositiveIntOption = (raw: string | undefined, flagName: string): number => {
  if (raw === undefined || !POSITIVE_INT_PATTERN.test(raw.trim())) {
    throw new Error(`参数 ${flagName} 必须为正整数（收到：${raw ?? '空'}）`);
  }
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`参数 ${flagName} 超出安全整数范围：${raw}`);
  }
  return value;
};

export const writeJsonReport = (reportPath: string, payload: unknown): string => {
  const resolvedPath = resolve(reportPath);
  mkdirSync(dirname(resolvedPath), { recursive: true });
  writeFileSync(resolvedPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return resolvedPath;
};
