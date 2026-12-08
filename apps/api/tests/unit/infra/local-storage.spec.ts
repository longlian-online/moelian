import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NodeAdapter } from '@nestjs/platform-node';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AppConfigModule } from '#infra/config/app-config.module.ts';
import { AppConfigService } from '#infra/config/app-config.service.ts';
import { ErrorsModule } from '#infra/errors/errors.module.ts';
import { ObservabilityModule } from '#infra/observability/observability.module.ts';
import { SecurityModule } from '#infra/security/security.module.ts';
import { LocalObjectStorageService } from '#infra/storage/local-object-storage.service.ts';
import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { StorageModule } from '#infra/storage/storage.module.ts';
import { UPLOAD_STORAGE_ORCHESTRATOR } from '#infra/storage/storage.tokens.ts';
import type { UploadStorageOrchestrator } from '@moelian/upload-engine/server';

import { configureApiApp } from '../../../src/app.module.ts';

const TEST_JWT_SECRET = 'local-storage-test-jwt-secret-at-least-32-characters';
const TEST_DB_URL = 'postgresql://moelian:moelian@127.0.0.1:5432/moelian_api_test';

const createStorageTestApp = async (envOverrides: Readonly<Record<string, string>>) => {
  const moduleRef = await Test.createTestingModule({
    imports: [
      AppConfigModule.forRoot({
        env: {
          NODE_ENV: 'development',
          DATABASE_URL: TEST_DB_URL,
          JWT_SECRET: TEST_JWT_SECRET,
          ...envOverrides,
        },
      }),
      ObservabilityModule,
      ErrorsModule,
      SecurityModule,
      StorageModule,
    ],
  }).compile();

  const adapter = new NodeAdapter({ trustProxy: 'loopback' });
  const app = moduleRef.createNestApplication<NestNodeApplication>(adapter, {
    bodyParser: false,
  });
  configureApiApp(app, app.get(AppConfigService));
  await app.init();
  return app;
};

describe('LocalObjectStorageService 与 /__dev/storage/* 开发态端点', () => {
  let tempDir: string;
  let app: NestNodeApplication | undefined;

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'moelian-local-storage-'));
  });

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    await rm(tempDir, { recursive: true, force: true });
  });

  it('完成预签名 PUT 上传、跨子域安全头 GET 读取、长路径转正、文本截断与目录清理闭环', async () => {
    app = await createStorageTestApp({
      STORAGE_DRIVER: 'local',
      LOCAL_STORAGE_DIR: tempDir,
      LOCAL_STORAGE_PUBLIC_BASE_URL: 'https://api.moelian.orb.local',
    });
    const storage = app.get(ObjectStorageService);
    const orchestrator = app.get<UploadStorageOrchestrator>(UPLOAD_STORAGE_ORCHESTRATOR);
    expect(storage).toBeInstanceOf(LocalObjectStorageService);

    const longStagingPrefix =
      'UploadStaging/019abcde-1234-5678-9abc-def012345678/ch-1-019abcde-1234-5678-9abc-def012345678/';
    const longFinalPrefix =
      'ExtractNovel/019abcde-1234-5678-9abc-def012345678/ch-1-019abcde-1234-5678-9abc-def012345678/';

    const indexJson = JSON.stringify([{ type: 'text', content: '本地存储正文测试' }]);
    const indexKey = `${longStagingPrefix}index.json`;
    const imageKey = `${longStagingPrefix}fig1.webp`;
    const imageBytes = Buffer.from([
      0x52, 0x49, 0x46, 0x46, 0x18, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);

    const indexSignedUrl = new URL(await storage.getPresignedUploadUrl(indexKey));
    const imageSignedUrl = new URL(await storage.getPresignedUploadUrl(imageKey));
    expect(indexSignedUrl.origin).toBe('https://api.moelian.orb.local');

    const putIndexRes = await app.inject({
      method: 'PUT',
      url: `${indexSignedUrl.pathname}${indexSignedUrl.search}`,
      headers: { 'content-type': 'application/json' },
      payload: indexJson,
    });
    expect(putIndexRes.statusCode).toBe(200);

    const putImageRes = await app.inject({
      method: 'PUT',
      url: `${imageSignedUrl.pathname}${imageSignedUrl.search}`,
      headers: { 'content-type': 'image/webp' },
      payload: imageBytes,
    });
    expect(putImageRes.statusCode).toBe(200);

    // 校验伪造签名与过期签名被拒绝
    const tamperedRes = await app.inject({
      method: 'PUT',
      url: `${indexSignedUrl.pathname}?expires=9999999999&sig=${'0'.repeat(64)}`,
      headers: { 'content-type': 'application/json' },
      payload: indexJson,
    });
    expect(tamperedRes.statusCode).toBe(403);

    const expiredUrl = new URL(await storage.getPresignedUploadUrl(indexKey, -10));
    const expiredRes = await app.inject({
      method: 'PUT',
      url: `${expiredUrl.pathname}${expiredUrl.search}`,
      headers: { 'content-type': 'application/json' },
      payload: indexJson,
    });
    expect(expiredRes.statusCode).toBe(403);

    // 校验路径穿越与内部 .tmp 目录访问均被拒绝
    const encodedTraversalRes = await app.inject({
      method: 'GET',
      url: `/__dev/storage/Cover/${encodeURIComponent('../secret.txt')}`,
    });
    expect(encodedTraversalRes.statusCode).toBe(400);

    const tmpAccessRes = await app.inject({
      method: 'GET',
      url: '/__dev/storage/.tmp/in-flight',
    });
    expect(tmpAccessRes.statusCode).toBe(400);

    await expect(storage.readTextObject('../secret.txt', 128)).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      status: 400,
    });
    await expect(storage.getPresignedUploadUrl('Cover/../secret.txt')).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      status: 400,
    });

    // 校验经编排器重排转正（sourceName -> targetName）与目录列举、文本读取
    const promoted = await orchestrator.promoteChapter({
      sourcePrefix: longStagingPrefix,
      destinationPrefix: longFinalPrefix,
      files: [
        {
          sourceName: 'index.json',
          targetName: 'index.json',
          expectedSize: Buffer.byteLength(indexJson, 'utf8'),
        },
        {
          sourceName: 'fig1.webp',
          targetName: 'placeholder_1.webp',
          expectedSize: imageBytes.byteLength,
        },
      ],
    });
    expect(promoted).toEqual({
      objects: [
        { key: `${longFinalPrefix}index.json`, size: Buffer.byteLength(indexJson, 'utf8') },
        { key: `${longFinalPrefix}placeholder_1.webp`, size: imageBytes.byteLength },
      ],
      totalBytes: Buffer.byteLength(indexJson, 'utf8') + imageBytes.byteLength,
    });

    await expect(storage.readTextObject(`${longFinalPrefix}index.json`, 4096)).resolves.toBe(
      indexJson,
    );
    await expect(
      storage.readTextObject(`${longFinalPrefix}missing.json`, 4096),
    ).resolves.toBeNull();
    await expect(storage.readTextObject('ExtractNovel', 4096)).resolves.toBeNull();

    await expect(storage.listDirectoryObjects(longFinalPrefix)).resolves.toEqual([
      { key: `${longFinalPrefix}index.json`, size: Buffer.byteLength(indexJson, 'utf8') },
      { key: `${longFinalPrefix}placeholder_1.webp`, size: imageBytes.byteLength },
    ]);

    // GET 读取返回正确 MIME 与 Cross-Origin-Resource-Policy: same-site
    const getImageUrl = new URL(storage.getPublicReadUrl(`${longFinalPrefix}placeholder_1.webp`));
    const getImageRes = await app.inject({
      method: 'GET',
      url: getImageUrl.pathname,
    });
    expect(getImageRes.statusCode).toBe(200);
    expect(getImageRes.headers['content-type']).toBe('image/webp');
    expect(getImageRes.headers['cross-origin-resource-policy']).toBe('same-site');
    expect(getImageRes.headers['cache-control']).toBe('no-cache');
    expect(getImageRes.rawPayload).toEqual(imageBytes);

    // 校验超过 50 MiB 上限的 Content-Length 被拒绝并返回 413 PAYLOAD_TOO_LARGE
    const oversizeUrl = new URL(await storage.getPresignedUploadUrl('Cover/oversize.webp'));
    const oversizeRes = await app.inject({
      method: 'PUT',
      url: `${oversizeUrl.pathname}${oversizeUrl.search}`,
      headers: {
        'content-type': 'image/webp',
        'content-length': String(50 * 1024 * 1024 + 1),
      },
      payload: Buffer.from('tiny'),
    });
    expect(oversizeRes.statusCode).toBe(413);

    // 通过编排器 deletePrefix 删除暂存目录后列举为空、读取返回 404
    await orchestrator.deletePrefix(longStagingPrefix);
    await expect(storage.listDirectoryObjects(longStagingPrefix)).resolves.toEqual([]);
    const deletedGetRes = await app.inject({
      method: 'GET',
      url: indexSignedUrl.pathname,
    });
    expect(deletedGetRes.statusCode).toBe(404);
  });

  it('STORAGE_DRIVER=cos 时 /__dev/storage/* 返回 404 不可达', async () => {
    app = await createStorageTestApp({
      STORAGE_DRIVER: 'cos',
      COS_URL: 'https://cdn.example.com',
    });

    const getRes = await app.inject({
      method: 'GET',
      url: '/__dev/storage/Cover/test.webp',
    });
    expect(getRes.statusCode).toBe(404);

    const putRes = await app.inject({
      method: 'PUT',
      url: '/__dev/storage/Cover/test.webp',
      headers: { 'content-type': 'application/json' },
      payload: '{}',
    });
    expect(putRes.statusCode).toBe(404);
  });

  it('StorageModule 装配 UPLOAD_STORAGE_ORCHESTRATOR 并支持 headObject / putObject 原子写与读写签名域隔离', async () => {
    app = await createStorageTestApp({
      STORAGE_DRIVER: 'local',
      LOCAL_STORAGE_DIR: tempDir,
      LOCAL_STORAGE_PUBLIC_BASE_URL: 'https://api.moelian.orb.local',
    });
    const storage = app.get(ObjectStorageService);
    const orchestrator = app.get<UploadStorageOrchestrator>(UPLOAD_STORAGE_ORCHESTRATOR);
    expect(typeof orchestrator.verifyStagingObjects).toBe('function');
    expect(typeof orchestrator.promoteChapter).toBe('function');
    expect(typeof orchestrator.verifySingleAsset).toBe('function');
    expect(typeof orchestrator.writeNovelIndex).toBe('function');
    expect(typeof orchestrator.deletePrefix).toBe('function');

    // putObject 原子写入与覆写，零 .tmp 残留
    const key = 'UploadStaging/unit-1/index.json';
    await storage.putObject(key, '{"v":1}', 'application/json');
    await storage.putObject(key, new TextEncoder().encode('{"v":"更新🌸"}'), 'application/json');
    const expectedSize = Buffer.byteLength('{"v":"更新🌸"}', 'utf8');

    const tmpFiles = await readdir(join(tempDir, '.tmp'));
    expect(tmpFiles).toEqual([]);

    // headObject 覆盖存在、缺失、目录与路径穿越
    await expect(storage.headObject(key)).resolves.toEqual({ size: expectedSize });
    await expect(storage.headObject('UploadStaging/unit-1/missing.json')).resolves.toBeNull();
    await expect(storage.headObject('UploadStaging/unit-1')).resolves.toBeNull();
    await expect(storage.headObject('../escape.json')).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      status: 400,
    });
    await expect(storage.putObject('../escape.json', 'x', 'text/plain')).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      status: 400,
    });
    await expect(storage.getPresignedReadUrl('../escape.json')).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      status: 400,
    });

    // getPresignedReadUrl 合法读 200，篡改/过期/单缺参数均 403
    const readSignedUrl = new URL(await storage.getPresignedReadUrl(key));
    const okReadRes = await app.inject({
      method: 'GET',
      url: `${readSignedUrl.pathname}${readSignedUrl.search}`,
    });
    expect(okReadRes.statusCode).toBe(200);
    expect(okReadRes.body).toBe('{"v":"更新🌸"}');

    const tamperedReadRes = await app.inject({
      method: 'GET',
      url: `${readSignedUrl.pathname}?expires=9999999999&sig=${'a'.repeat(64)}`,
    });
    expect(tamperedReadRes.statusCode).toBe(403);

    const missingSigRes = await app.inject({
      method: 'GET',
      url: `${readSignedUrl.pathname}?expires=9999999999`,
    });
    expect(missingSigRes.statusCode).toBe(403);

    const expiredReadUrl = new URL(await storage.getPresignedReadUrl(key, -10));
    const expiredReadRes = await app.inject({
      method: 'GET',
      url: `${expiredReadUrl.pathname}${expiredReadUrl.search}`,
    });
    expect(expiredReadRes.statusCode).toBe(403);

    // 读写签名作用域严格隔离：读签名不能用于 PUT，PUT 签名不能用于 GET
    const putWithReadSigRes = await app.inject({
      method: 'PUT',
      url: `${readSignedUrl.pathname}${readSignedUrl.search}`,
      headers: { 'content-type': 'application/json' },
      payload: '{"hijack":true}',
    });
    expect(putWithReadSigRes.statusCode).toBe(403);

    const uploadSignedUrl = new URL(await storage.getPresignedUploadUrl(key));
    const getWithPutSigRes = await app.inject({
      method: 'GET',
      url: `${uploadSignedUrl.pathname}${uploadSignedUrl.search}`,
    });
    expect(getWithPutSigRes.statusCode).toBe(403);

    // 无签名参数的公开读保持兼容
    const publicReadRes = await app.inject({
      method: 'GET',
      url: readSignedUrl.pathname,
    });
    expect(publicReadRes.statusCode).toBe(200);
    expect(publicReadRes.body).toBe('{"v":"更新🌸"}');
  });
});
