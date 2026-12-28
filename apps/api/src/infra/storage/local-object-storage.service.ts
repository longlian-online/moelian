import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  copyFile,
  mkdir,
  open,
  readdir,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { dirname, join, relative, resolve, sep } from 'node:path';

import { Injectable } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { LOCAL_STORAGE_DEV_PATH_PREFIX } from '#infra/config/env.schema.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { DEFAULT_PRESIGNED_EXPIRES_SECONDS } from '@moelian/upload-engine/server';
import type {
  StorageDirectoryObject,
  StorageObjectHead,
  StoragePutBody,
} from '@moelian/upload-engine/server';

import { ObjectStorageService } from './object-storage.service.ts';

const TEMP_DIR_NAME = '.tmp';
const PUT_SIGNATURE_SCOPE = 'moelian-local-storage-put-v1';
const READ_SIGNATURE_SCOPE = 'moelian-local-storage-get-v1';
const POSITIVE_INT_PATTERN = /^\d+$/;
const HEX_DIGEST_PATTERN = /^[0-9a-f]{64}$/;

type SignatureScope = typeof PUT_SIGNATURE_SCOPE | typeof READ_SIGNATURE_SCOPE;

const isNodeErrorCode = (error: unknown, code: string): boolean =>
  error instanceof Error && 'code' in error && error.code === code;

const firstHeaderValue = (value: string | Array<string> | undefined): string | undefined =>
  typeof value === 'string' ? value : value?.[0];

const validatePathSegments = (segments: Array<string>): void => {
  if (segments.length === 0) {
    throw new AppError('BAD_REQUEST', '非法对象存储路径');
  }
  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment === '.' ||
      segment === '..' ||
      segment === TEMP_DIR_NAME ||
      segment.includes('\0') ||
      segment.includes('\\')
    ) {
      throw new AppError('BAD_REQUEST', '非法对象存储路径');
    }
  }
};

const normalizeObjectKey = (rawKey: string): string => {
  const trimmed = rawKey.startsWith('/') ? rawKey.slice(1) : rawKey;
  if (trimmed.length === 0 || trimmed.endsWith('/')) {
    throw new AppError('BAD_REQUEST', '非法对象存储路径');
  }
  const segments = trimmed.split('/');
  validatePathSegments(segments);
  return segments.join('/');
};

const normalizeDirectoryPrefix = (rawPrefix: string): string => {
  const trimmed = rawPrefix.startsWith('/') ? rawPrefix.slice(1) : rawPrefix;
  const withoutTrailing = trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
  const segments = withoutTrailing.split('/');
  validatePathSegments(segments);
  return segments.join('/');
};

const encodeKeyForUrl = (normalizedKey: string): string =>
  normalizedKey.split('/').map(encodeURIComponent).join('/');

export interface LocalStorageReadableObject {
  path: string;
  size: number;
}

@Injectable()
export class LocalObjectStorageService extends ObjectStorageService {
  private readonly rootDir: string;

  constructor(
    private readonly config: AppConfigService,
    private readonly logger: AppLoggerService,
  ) {
    super();
    this.rootDir = resolve(this.config.storage.localDir);
    this.logger.debug('本地磁盘对象存储已启用', { dir: this.rootDir });
  }

  private resolveSafePath(normalizedRelativePath: string): string {
    const target = resolve(this.rootDir, normalizedRelativePath);
    if (!target.startsWith(`${this.rootDir}${sep}`)) {
      throw new AppError('BAD_REQUEST', '非法对象存储路径');
    }
    return target;
  }

  private computeSignature(
    scope: SignatureScope,
    normalizedKey: string,
    expiresEpochSec: number,
  ): string {
    return createHmac('sha256', this.config.auth.jwtSecret)
      .update(`${scope}\n${normalizedKey}\n${expiresEpochSec}`)
      .digest('hex');
  }

  private buildPresignedUrl(
    scope: SignatureScope,
    key: string,
    expiresInSeconds: number,
  ): Promise<string> {
    try {
      const normalizedKey = normalizeObjectKey(key);
      const expires = Math.floor(Date.now() / 1000) + expiresInSeconds;
      const sig = this.computeSignature(scope, normalizedKey, expires);
      const encoded = encodeKeyForUrl(normalizedKey);
      return Promise.resolve(
        `${this.config.storage.localPublicBaseUrl}${LOCAL_STORAGE_DEV_PATH_PREFIX}${encoded}?expires=${expires}&sig=${sig}`,
      );
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private verifyScopedSignature(
    scope: SignatureScope,
    rawKey: string,
    expiresParam: string | null,
    sigParam: string | null,
    failureMessage: string,
  ): string {
    const normalizedKey = normalizeObjectKey(rawKey);
    if (
      !expiresParam ||
      !POSITIVE_INT_PATTERN.test(expiresParam) ||
      !sigParam ||
      !HEX_DIGEST_PATTERN.test(sigParam)
    ) {
      throw new AppError('FORBIDDEN', failureMessage);
    }
    const expires = Number(expiresParam);
    if (!Number.isSafeInteger(expires) || expires < Math.floor(Date.now() / 1000)) {
      throw new AppError('FORBIDDEN', failureMessage);
    }
    const expected = this.computeSignature(scope, normalizedKey, expires);
    const expectedBuf = Buffer.from(expected, 'hex');
    const actualBuf = Buffer.from(sigParam, 'hex');
    if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
      throw new AppError('FORBIDDEN', failureMessage);
    }
    return normalizedKey;
  }

  getPresignedUploadUrl(
    key: string,
    expiresInSeconds: number = DEFAULT_PRESIGNED_EXPIRES_SECONDS,
  ): Promise<string> {
    return this.buildPresignedUrl(PUT_SIGNATURE_SCOPE, key, expiresInSeconds);
  }

  getPresignedReadUrl(
    key: string,
    expiresInSeconds: number = DEFAULT_PRESIGNED_EXPIRES_SECONDS,
  ): Promise<string> {
    return this.buildPresignedUrl(READ_SIGNATURE_SCOPE, key, expiresInSeconds);
  }

  getPublicReadUrl(key: string): string {
    const normalizedKey = normalizeObjectKey(key);
    return `${this.config.storage.localPublicBaseUrl}${LOCAL_STORAGE_DEV_PATH_PREFIX}${encodeKeyForUrl(normalizedKey)}`;
  }

  verifyUploadSignature(
    rawKey: string,
    expiresParam: string | null,
    sigParam: string | null,
  ): string {
    return this.verifyScopedSignature(
      PUT_SIGNATURE_SCOPE,
      rawKey,
      expiresParam,
      sigParam,
      '上传签名无效或已过期',
    );
  }

  verifyReadSignature(
    rawKey: string,
    expiresParam: string | null,
    sigParam: string | null,
  ): string {
    return this.verifyScopedSignature(
      READ_SIGNATURE_SCOPE,
      rawKey,
      expiresParam,
      sigParam,
      '读取签名无效或已过期',
    );
  }

  async headObject(key: string): Promise<StorageObjectHead | null> {
    const found = await this.openObjectForRead(key);
    if (!found) {
      return null;
    }
    return { size: found.size };
  }

  async putObject(key: string, body: StoragePutBody, _contentType: string): Promise<void> {
    const normalizedKey = normalizeObjectKey(key);
    const targetPath = this.resolveSafePath(normalizedKey);
    const tmpDir = join(this.rootDir, TEMP_DIR_NAME);
    const tmpPath = join(tmpDir, randomUUID());
    await mkdir(tmpDir, { recursive: true });
    try {
      await writeFile(tmpPath, body);
      await mkdir(dirname(targetPath), { recursive: true });
      await rename(tmpPath, targetPath);
    } catch (error: unknown) {
      await rm(tmpPath, { force: true }).catch(() => {
        // pass
      });
      throw error;
    }
  }

  async writeObjectFromStream(
    normalizedKey: string,
    req: IncomingMessage,
    maxBytes: number,
  ): Promise<void> {
    const contentLength = firstHeaderValue(req.headers['content-length']);
    if (contentLength !== undefined && Number(contentLength) > maxBytes) {
      throw new AppError('PAYLOAD_TOO_LARGE');
    }

    const targetPath = this.resolveSafePath(normalizedKey);
    const tmpDir = join(this.rootDir, TEMP_DIR_NAME);
    const tmpPath = join(tmpDir, randomUUID());
    await mkdir(tmpDir, { recursive: true });

    let size = 0;
    let closed = false;
    const handle = await open(tmpPath, 'w');
    try {
      for await (const part of req.iterator({ destroyOnReturn: false })) {
        const chunk: unknown = part;
        if (!(chunk instanceof Uint8Array)) {
          throw new TypeError('上传请求流未返回字节数据');
        }
        size += chunk.byteLength;
        if (size > maxBytes) {
          throw new AppError('PAYLOAD_TOO_LARGE');
        }
        await handle.write(chunk);
      }
      await handle.close();
      closed = true;
      await mkdir(dirname(targetPath), { recursive: true });
      await rename(tmpPath, targetPath);
    } catch (error: unknown) {
      if (!closed) {
        await handle.close().catch(() => {
          // pass
        });
      }
      await rm(tmpPath, { force: true }).catch(() => {
        // pass
      });
      throw error;
    }
  }

  async openObjectForRead(rawKey: string): Promise<LocalStorageReadableObject | null> {
    const normalizedKey = normalizeObjectKey(rawKey);
    const targetPath = this.resolveSafePath(normalizedKey);
    try {
      const info = await stat(targetPath);
      if (!info.isFile()) {
        return null;
      }
      return { path: targetPath, size: info.size };
    } catch (error: unknown) {
      if (isNodeErrorCode(error, 'ENOENT') || isNodeErrorCode(error, 'ENOTDIR')) {
        return null;
      }
      throw error;
    }
  }

  async listDirectoryObjects(prefix: string): Promise<Array<StorageDirectoryObject>> {
    const normalizedPrefix = normalizeDirectoryPrefix(prefix);
    const startDir = this.resolveSafePath(normalizedPrefix);
    const objects: Array<StorageDirectoryObject> = [];

    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch (error: unknown) {
        if (isNodeErrorCode(error, 'ENOENT') || isNodeErrorCode(error, 'ENOTDIR')) {
          return;
        }
        throw error;
      }

      for (const entry of entries) {
        if (entry.name === TEMP_DIR_NAME) continue;
        const fullPath = join(dir, entry.name);
        if (entry.isDirectory()) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- 按目录深度优先遍历本地存储文件，避免并发句柄激增
          await walk(fullPath);
        } else if (entry.isFile()) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- 按序读取文件元信息构造对象列表
          const info = await stat(fullPath);
          const relKey = relative(this.rootDir, fullPath).split(sep).join('/');
          objects.push({ key: relKey, size: info.size });
        }
      }
    };

    await walk(startDir);
    return objects.toSorted((left, right) => left.key.localeCompare(right.key));
  }

  async readTextObject(key: string, maxBytes: number): Promise<string | null> {
    return (await this.readBytesObject(key, maxBytes))?.toString('utf8') ?? null;
  }
  async readBytesObject(key: string, maxBytes: number): Promise<Buffer | null> {
    const normalizedKey = normalizeObjectKey(key);
    const targetPath = this.resolveSafePath(normalizedKey);
    let handle;
    try {
      handle = await open(targetPath, 'r');
    } catch (error: unknown) {
      if (
        isNodeErrorCode(error, 'ENOENT') ||
        isNodeErrorCode(error, 'ENOTDIR') ||
        isNodeErrorCode(error, 'EISDIR')
      ) {
        return null;
      }
      throw error;
    }

    try {
      const info = await handle.stat();
      if (!info.isFile()) {
        return null;
      }
      const length = Math.min(info.size, Math.max(0, maxBytes));
      if (length === 0) {
        return Buffer.alloc(0);
      }
      const buffer = Buffer.allocUnsafe(length);
      const { bytesRead } = await handle.read(buffer, 0, length, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  async copyObject(sourceKey: string, destinationKey: string): Promise<void> {
    const srcPath = this.resolveSafePath(normalizeObjectKey(sourceKey));
    const destPath = this.resolveSafePath(normalizeObjectKey(destinationKey));
    await mkdir(dirname(destPath), { recursive: true });
    await copyFile(srcPath, destPath);
  }

  async deleteObject(key: string): Promise<void> {
    const targetPath = this.resolveSafePath(normalizeObjectKey(key));
    await rm(targetPath, { force: true });
    await this.pruneEmptyParentDirs(dirname(targetPath));
  }

  async deleteObjects(keys: Array<string>): Promise<void> {
    await Promise.all(keys.map((key) => this.deleteObject(key)));
  }

  private async pruneEmptyParentDirs(startDir: string): Promise<void> {
    let current = startDir;
    while (current.startsWith(`${this.rootDir}${sep}`) && current !== this.rootDir) {
      try {
        // oxlint-disable-next-line eslint/no-await-in-loop -- 沿父目录逐级清理空目录，遇非空目录立即中止
        await rmdir(current);
      } catch {
        break;
      }
      current = dirname(current);
    }
  }
}
