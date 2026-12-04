import { NodeAdapter } from '@nestjs/platform-node';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ResourceType, Role } from '@moelian/contracts/common';
import { ContentType, LengthType, SerialStatus, Status } from '@moelian/db';

import { AppModule, configureApiApp } from '../../src/app.module.ts';
import { AppConfigService } from '../../src/infra/config/app-config.service.ts';
import { DB_CLIENT } from '../../src/infra/db/db.tokens.ts';
import { sanitizeLogValue } from '../../src/infra/observability/log-sanitizer.ts';
import { AppLoggerService } from '../../src/infra/observability/logger.service.ts';
import type { AuthUser } from '../../src/infra/security/auth.decorators.ts';
import { signTestAccessToken } from '../helpers/auth.ts';
import { createPgliteTestDb } from '../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../helpers/pglite-db.ts';

const TEST_JWT_SECRET = 'full-contract-e2e-jwt-secret-at-least-32-characters';
const TEST_REQUEST_UUID = '550e8400-e29b-41d4-a716-446655440001';

const signToken = (user: AuthUser): Promise<string> => signTestAccessToken(user, TEST_JWT_SECRET);

describe('Full AppModule E2E 契约与安全验收（10 域 48 端点，PGlite 真实库）', () => {
  let testDb: PgliteTestDb;
  let app: NestNodeApplication | undefined;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await testDb.close();
  });

  const bootFullApp = async (options?: { readonly docsEnabled?: boolean }) => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('DATABASE_URL', 'postgresql://e2e:e2e@127.0.0.1:5432/moelian_api_test');
    vi.stubEnv('JWT_SECRET', TEST_JWT_SECRET);
    vi.stubEnv('DOCS_ENABLED', options?.docsEnabled ? 'true' : 'false');
    vi.stubEnv('CLEANUP_CRON_ENABLED', 'false');
    vi.stubEnv('COS_URL', 'https://cdn.example.com');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.forRoot()],
    })
      .overrideProvider(DB_CLIENT)
      .useValue(testDb.db)
      .compile();

    const adapter = new NodeAdapter({ trustProxy: 'loopback' });
    const instance = moduleRef.createNestApplication<NestNodeApplication>(adapter, {
      bodyParser: false,
    });
    configureApiApp(instance, instance.get(AppConfigService));
    await instance.init();
    app = instance;
    return { app: instance };
  };

  const seedWorkWithChapters = async () => {
    const product1 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/e2e/c1/',
        name: 'c1',
        ext: '',
        size: 100,
        status: Status.Enable,
        updated_at: new Date(),
      },
    });
    const product2 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/e2e/c2/',
        name: 'c2',
        ext: '',
        size: 100,
        status: Status.Enable,
        updated_at: new Date(),
      },
    });
    const tagDaily = await testDb.db.tag.create({
      data: { content: '日常', updated_at: new Date() },
    });
    const tagOther = await testDb.db.tag.create({
      data: { content: '冒险', updated_at: new Date() },
    });
    const work = await testDb.db.work.create({
      data: {
        biz_no: 'e2e-work-1',
        title: '全量契约测试作品',
        content_type: ContentType.Manga,
        author: '作者',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: Status.Enable,
      },
    });
    await testDb.db.workTags.create({
      data: { work_id: work.id, tag_id: tagDaily.id },
    });
    const ch1 = await testDb.db.chapter.create({
      data: {
        biz_no: 'e2e-ch-1',
        work_id: work.id,
        no: 1,
        priority: 1,
        title: '第一话',
        content_type: ContentType.Manga,
        status: Status.Enable,
        product_id: product1.id,
      },
    });
    const ch2 = await testDb.db.chapter.create({
      data: {
        biz_no: 'e2e-ch-2',
        work_id: work.id,
        no: 2,
        priority: 2,
        title: '第二话',
        content_type: ContentType.Manga,
        status: Status.Disable,
        product_id: product2.id,
      },
    });
    return { work, ch1, ch2, tagDaily, tagOther };
  };

  it('完整装配全部 10 个业务域与 48 端点 OpenAPI、Scalar 开关及健康探针', async () => {
    const { app: withDocs } = await bootFullApp({ docsEnabled: true });

    const healthRes = await withDocs.inject({
      method: 'GET',
      url: '/healthz',
      headers: { 'x-request-id': 'forged-id' },
    });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.headers['x-request-id']).toBeTruthy();
    expect(healthRes.headers['x-request-id']).not.toBe('forged-id');

    const readyRes = await withDocs.inject({ method: 'GET', url: '/readyz' });
    expect(readyRes.statusCode).toBe(200);

    const specRes = await withDocs.inject({ method: 'GET', url: '/openapi.json' });
    expect(specRes.statusCode).toBe(200);
    const spec = specRes.json<{
      openapi: string;
      paths: Record<string, Record<string, unknown>>;
    }>();
    expect(spec.openapi).toBe('3.1.0');
    const operationCount = Object.values(spec.paths).reduce(
      (sum, methods) => sum + Object.keys(methods).length,
      0,
    );
    expect(operationCount).toBe(48);

    const docsRes = await withDocs.inject({ method: 'GET', url: '/docs' });
    expect(docsRes.statusCode).toBe(200);
    expect(docsRes.body.toLowerCase()).toContain('scalar');

    const rootWithDocsRes = await withDocs.inject({ method: 'GET', url: '/' });
    expect(rootWithDocsRes.statusCode).toBe(200);
    const rootWithDocsBody = rootWithDocsRes.json<{
      service: string;
      message: string;
      docs?: string;
      openapi?: string;
    }>();
    expect(rootWithDocsBody.service).toBe('moelian-api');
    expect(rootWithDocsBody.message).toContain('moelian');
    expect(rootWithDocsBody.docs).toBe('/docs');
    expect(rootWithDocsBody.openapi).toBe('/openapi.json');

    await withDocs.close();
    app = undefined;

    const { app: withoutDocs } = await bootFullApp({ docsEnabled: false });
    expect((await withoutDocs.inject({ method: 'GET', url: '/openapi.json' })).statusCode).toBe(
      404,
    );
    expect((await withoutDocs.inject({ method: 'GET', url: '/docs' })).statusCode).toBe(404);

    const rootWithoutDocsRes = await withoutDocs.inject({ method: 'GET', url: '/' });
    expect(rootWithoutDocsRes.statusCode).toBe(200);
    const rootWithoutDocsBody = rootWithoutDocsRes.json<{
      service: string;
      message: string;
      docs?: string;
      openapi?: string;
    }>();
    expect(rootWithoutDocsBody.service).toBe('moelian-api');
    expect(rootWithoutDocsBody.message).toContain('moelian');
    expect(rootWithoutDocsBody.docs).toBeUndefined();
    expect(rootWithoutDocsBody.openapi).toBeUndefined();
  });

  it('验证 feedback 413/415 流式拒收、3 次/10 分限流、真实落库分页及管理端 private, no-store 响应头', async () => {
    const { app: instance } = await bootFullApp();

    const gzipRes = await instance.inject({
      method: 'POST',
      url: '/public/feedbacks',
      headers: {
        'content-type': 'application/json',
        'content-encoding': 'gzip',
      },
      payload: JSON.stringify({ content: '这是一条正常的反馈内容' }),
    });
    expect(gzipRes.statusCode).toBe(415);
    expect(gzipRes.json()).toMatchObject({ code: 'UNSUPPORTED_MEDIA_TYPE' });

    const tooLargeRes = await instance.inject({
      method: 'POST',
      url: '/public/feedbacks',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ content: 'a'.repeat(17 * 1024) }),
    });
    expect(tooLargeRes.statusCode).toBe(413);
    expect(tooLargeRes.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const okRes = await instance.inject({
        method: 'POST',
        url: '/public/feedbacks',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ content: `第 ${attempt + 1} 条测试反馈内容` }),
      });
      expect(okRes.statusCode).toBe(204);
    }

    const throttledRes = await instance.inject({
      method: 'POST',
      url: '/public/feedbacks',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ content: '第 4 条触发限流的反馈内容' }),
    });
    expect(throttledRes.statusCode).toBe(429);
    expect(throttledRes.json()).toMatchObject({ code: 'TOO_MANY_REQUESTS' });

    const unauthRes = await instance.inject({ method: 'GET', url: '/admin/feedbacks' });
    expect(unauthRes.statusCode).toBe(401);

    const token = await signToken({ id: 2, username: 'editor', role: Role.Normal });
    const listRes = await instance.inject({
      method: 'GET',
      url: '/admin/feedbacks?page=1&limit=10',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.headers['cache-control']).toBe('private, no-store');
    expect(listRes.json()).toMatchObject({ total: 3 });
  });

  it('验证 reader-classifications 4 KiB 上限、真实 DB 409 幂等冲突、5 次/10 分限流与 SuperAdmin 守卫', async () => {
    const { work, ch1, ch2, tagDaily, tagOther } = await seedWorkWithChapters();
    await testDb.db.chapter.update({
      where: { id: ch2.id },
      data: { status: Status.Enable },
    });
    const { app: instance } = await bootFullApp();

    const tooLargeRes = await instance.inject({
      method: 'POST',
      url: '/public/reader-classifications',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ padding: 'x'.repeat(5 * 1024) }),
    });
    expect(tooLargeRes.statusCode).toBe(413);
    expect(tooLargeRes.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    const okRes = await instance.inject({
      method: 'POST',
      url: '/public/reader-classifications',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        workId: work.id,
        chapterId: ch1.id,
        genreTagIds: [tagDaily.id],
        requestId: TEST_REQUEST_UUID,
      }),
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json()).toEqual({ scene: 'FirstChapter' });

    const conflictRes = await instance.inject({
      method: 'POST',
      url: '/public/reader-classifications',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        workId: work.id,
        chapterId: ch1.id,
        genreTagIds: [tagOther.id],
        requestId: TEST_REQUEST_UUID,
      }),
    });
    expect(conflictRes.statusCode).toBe(409);
    expect(conflictRes.json()).toMatchObject({ code: 'REQUEST_ID_CONFLICT' });

    for (let index = 0; index < 3; index += 1) {
      const res = await instance.inject({
        method: 'POST',
        url: '/public/reader-classifications',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({
          workId: work.id,
          chapterId: ch1.id,
          genreTagIds: [tagDaily.id],
          requestId: `550e8400-e29b-41d4-a716-44665544001${index}`,
        }),
      });
      expect(res.statusCode).toBe(200);
    }

    const throttledRes = await instance.inject({
      method: 'POST',
      url: '/public/reader-classifications',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        workId: work.id,
        chapterId: ch1.id,
        genreTagIds: [tagDaily.id],
        requestId: '550e8400-e29b-41d4-a716-446655440099',
      }),
    });
    expect(throttledRes.statusCode).toBe(429);

    const normalToken = await signToken({ id: 2, username: 'editor', role: Role.Normal });
    const summaryRes = await instance.inject({
      method: 'GET',
      url: `/admin/works/${work.id}/reader-classifications`,
      headers: { authorization: `Bearer ${normalToken}` },
    });
    expect(summaryRes.statusCode).toBe(200);
    expect(summaryRes.headers['cache-control']).toBe('private, no-store');
    expect(summaryRes.json()).toMatchObject({
      workId: work.id,
      title: '全量契约测试作品',
      officialTags: ['日常'],
      totals: { all: 4, firstChapter: 4 },
    });

    const publishForbidden = await instance.inject({
      method: 'POST',
      url: `/admin/works/${work.id}/publish-all`,
      headers: { authorization: `Bearer ${normalToken}` },
    });
    expect(publishForbidden.statusCode).toBe(403);
    expect(publishForbidden.json()).toMatchObject({ code: 'FORBIDDEN' });

    const uploadForbidden = await instance.inject({
      method: 'POST',
      url: '/admin/upload-batches/cancel',
      headers: {
        authorization: `Bearer ${normalToken}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ workId: work.id, requestId: 'req-1' }),
    });
    expect(uploadForbidden.statusCode).toBe(403);
    expect(uploadForbidden.json()).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('验证全局请求体字节上限（/auth/login 16 KiB、/public/analytics/events 64 KiB 返回 413）与 oRPC 5xx 统一 defined:false 脱敏', async () => {
    const { app: instance } = await bootFullApp();

    const hugeLogin = await instance.inject({
      method: 'POST',
      url: '/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ username: 'editor', password: 'x'.repeat(17 * 1024) }),
    });
    expect(hugeLogin.statusCode).toBe(413);
    expect(hugeLogin.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    const hugeAnalytics = await instance.inject({
      method: 'POST',
      url: '/public/analytics/events',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ padding: 'x'.repeat(65 * 1024) }),
    });
    expect(hugeAnalytics.statusCode).toBe(413);
    expect(hugeAnalytics.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    const logger = instance.get(AppLoggerService);
    const errorSpy = vi.spyOn(logger, 'error');
    const boom = new TypeError('unexpected db failure Bearer secret-runtime-token');
    const transactionSpy = vi.spyOn(testDb.db, '$transaction').mockRejectedValueOnce(boom);

    try {
      const token = await signToken({ id: 2, username: 'editor', role: Role.Normal });
      const crashRes = await instance.inject({
        method: 'GET',
        url: '/admin/feedbacks?page=1&limit=10',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(crashRes.statusCode).toBe(500);
      expect(crashRes.json()).toEqual({
        defined: false,
        code: 'INTERNAL_SERVER_ERROR',
        message: '系统内部异常',
      });
    } finally {
      transactionSpy.mockRestore();
    }

    const serverErrorCalls = errorSpy.mock.calls.filter(
      ([, meta]) =>
        typeof meta === 'object' &&
        meta !== null &&
        'event' in meta &&
        meta.event === 'server.error',
    );
    expect(serverErrorCalls).toHaveLength(1);
    const loggedMeta = serverErrorCalls[0]?.[1] as { readonly error?: unknown };
    expect(loggedMeta.error).toBe(boom);
    const sanitized = sanitizeLogValue(loggedMeta.error) as Record<string, unknown>;
    expect(sanitized.name).toBe('TypeError');
    expect(sanitized.message).toBe('unexpected db failure Bearer [REDACTED]');
    expect(sanitized.stack).toContain('TypeError');
    expect(sanitized.stack).not.toContain('secret-runtime-token');
  });

  it('空请求体携带 Content-Type: application/json 时，无体接口正常成功，需体接口返回 400 且无 server.error', async () => {
    const { work } = await seedWorkWithChapters();
    const { app: instance } = await bootFullApp();
    const logger = instance.get(AppLoggerService);
    const errorSpy = vi.spyOn(logger, 'error');

    const logoutRes = await instance.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: { 'content-type': 'application/json' },
      payload: '',
    });
    expect(logoutRes.statusCode).toBe(204);

    const superAdminToken = await signToken({
      id: 1,
      username: 'admin',
      role: Role.SuperAdmin,
    });
    const publishRes = await instance.inject({
      method: 'POST',
      url: `/admin/works/${work.id}/publish-all`,
      headers: {
        authorization: `Bearer ${superAdminToken}`,
        'content-type': 'application/json',
      },
      payload: '',
    });
    expect(publishRes.statusCode).toBe(200);
    expect(publishRes.json()).toEqual({ published: 1, skipped: 1 });

    const emptyWorkRes = await instance.inject({
      method: 'POST',
      url: '/admin/works',
      headers: {
        authorization: `Bearer ${superAdminToken}`,
        'content-type': 'application/json',
      },
      payload: '',
    });
    expect(emptyWorkRes.statusCode).toBe(400);
    expect(emptyWorkRes.json()).toMatchObject({ code: 'BAD_REQUEST' });

    const emptyBatchRes = await instance.inject({
      method: 'POST',
      url: '/admin/upload-batches',
      headers: {
        authorization: `Bearer ${superAdminToken}`,
        'content-type': 'application/json',
      },
      payload: '',
    });
    expect(emptyBatchRes.statusCode).toBe(400);
    expect(emptyBatchRes.json()).toMatchObject({ code: 'BAD_REQUEST' });

    expect(errorSpy).not.toHaveBeenCalled();
  });
});
