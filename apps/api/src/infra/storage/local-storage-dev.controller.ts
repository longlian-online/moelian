import { createReadStream } from 'node:fs';
import { extname } from 'node:path';

import { Controller, Get, Param, Put, Req, Res, StreamableFile } from '@nestjs/common';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';
import { SkipThrottle } from '@nestjs/throttler';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { LOCAL_STORAGE_DEV_ROUTE } from '#infra/config/env.schema.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { Public } from '#infra/security/auth.decorators.ts';

import { LocalObjectStorageService } from './local-object-storage.service.ts';
import { ObjectStorageService } from './object-storage.service.ts';

const MAX_LOCAL_UPLOAD_BYTES = 50 * 1024 * 1024;

const CONTENT_TYPE_BY_EXT: Readonly<Record<string, string>> = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

const resolveContentType = (filePath: string): string =>
  CONTENT_TYPE_BY_EXT[extname(filePath).toLowerCase()] ?? 'application/octet-stream';

const isStringArray = (value: unknown): value is ReadonlyArray<string> =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

const extractStorageKey = (rawKey: unknown): string => {
  if (isStringArray(rawKey)) {
    if (rawKey.some((segment) => segment.includes('/') || segment.includes('\\'))) {
      throw new AppError('BAD_REQUEST', '非法对象存储路径');
    }
    return rawKey.join('/');
  }
  if (typeof rawKey === 'string' && rawKey.length > 0) {
    return rawKey;
  }
  throw new AppError('BAD_REQUEST', '缺少对象存储路径');
};

@Controller(LOCAL_STORAGE_DEV_ROUTE)
@Public()
@SkipThrottle()
export class LocalStorageDevController {
  constructor(
    private readonly config: AppConfigService,
    private readonly storage: ObjectStorageService,
  ) {}

  private requireLocalStorage(): LocalObjectStorageService {
    if (
      !this.config.isLocalStorageDevEnabled ||
      !(this.storage instanceof LocalObjectStorageService)
    ) {
      throw new AppError('NOT_FOUND');
    }
    return this.storage;
  }

  @Put('*key')
  async uploadObject(
    @Param('key') rawKey: string | ReadonlyArray<string> | undefined,
    @Req() req: NodeRequest,
  ): Promise<{ readonly ok: true }> {
    const storage = this.requireLocalStorage();
    const key = extractStorageKey(rawKey);
    const searchParams = new URL(req.url ?? '/', 'http://localhost').searchParams;
    const normalizedKey = storage.verifyUploadSignature(
      key,
      searchParams.get('expires'),
      searchParams.get('sig'),
    );
    await storage.writeObjectFromStream(normalizedKey, req, MAX_LOCAL_UPLOAD_BYTES);
    return { ok: true };
  }

  @Get('*key')
  async getObject(
    @Param('key') rawKey: string | ReadonlyArray<string> | undefined,
    @Req() req: NodeRequest,
    @Res({ passthrough: true }) res: NodeResponse,
  ): Promise<StreamableFile> {
    const storage = this.requireLocalStorage();
    const key = extractStorageKey(rawKey);
    const searchParams = new URL(req.url ?? '/', 'http://localhost').searchParams;
    const expiresParam = searchParams.get('expires');
    const sigParam = searchParams.get('sig');
    const readKey =
      expiresParam !== null || sigParam !== null
        ? storage.verifyReadSignature(key, expiresParam, sigParam)
        : key;
    const found = await storage.openObjectForRead(readKey);
    if (!found) {
      throw new AppError('NOT_FOUND');
    }

    res.setHeader('Cache-Control', 'no-cache');
    // 放行同站跨子域（admin.moelian.orb.local → api.moelian.orb.local）图片与静态资源加载。
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    return new StreamableFile(createReadStream(found.path), {
      type: resolveContentType(found.path),
      length: found.size,
    });
  }
}
