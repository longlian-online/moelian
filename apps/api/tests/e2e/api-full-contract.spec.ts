import { NodeAdapter } from '@nestjs/platform-node';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Role } from '@moelian/contracts/common';
import { ReaderClassificationScene, SerialStatus } from '@moelian/db';

import { AppModule, configureApiApp } from '../../src/app.module.ts';
import { AppConfigService } from '../../src/infra/config/app-config.module.ts';
import { DB_CLIENT } from '../../src/infra/db/db.tokens.ts';
import { sanitizeLogValue } from '../../src/infra/observability/log-sanitizer.ts';
import { AppLoggerService } from '../../src/infra/observability/logger.service.ts';
import type { AuthUser } from '../../src/infra/security/auth.decorators.ts';
import { signTestAccessToken } from '../helpers/auth.ts';

const TEST_JWT_SECRET = 'full-contract-e2e-jwt-secret-at-least-32-characters';
const TEST_REQUEST_UUID = '550e8400-e29b-41d4-a716-446655440001';

const signToken = (user: AuthUser): Promise<string> => signTestAccessToken(user, TEST_JWT_SECRET);

const createMockDb = () => {
  const db = {
    $queryRaw: vi
      .fn<(...args: Array<unknown>) => Promise<Array<unknown>>>()
      .mockResolvedValue([{ '?column?': 1 }]),
    $disconnect: vi.fn<() => Promise<void>>().mockResolvedValue(),
    $transaction: vi.fn<(arg: unknown) => Promise<unknown>>(),
    feedback: {
      create: vi.fn<() => Promise<{ id: number }>>().mockResolvedValue({ id: 1 }),
      count: vi.fn<() => Promise<number>>().mockResolvedValue(1),
      findMany: vi.fn<() => Promise<Array<unknown>>>().mockResolvedValue([
        {
          id: 1,
          content: '这是一条用于联调验收的读者反馈',
          contact: 'reader@example.com',
          created_at: new Date('2026-11-30T10:00:00.000Z'),
        },
      ]),
    },
    work: {
      findFirst: vi.fn<() => Promise<unknown>>().mockResolvedValue({
        id: 1,
        title: '全量契约测试作品',
        serial_status: SerialStatus.Serializing,
        content_type: 'Manga',
        workTags: [{ tag: { content: '日常' } }],
      }),
    },
    chapter: {
      findMany: vi
        .fn<() => Promise<Array<{ id: number }>>>()
        .mockResolvedValue([{ id: 10 }, { id: 20 }]),
      updateMany: vi.fn<() => Promise<{ count: number }>>().mockResolvedValue({ count: 1 }),
      count: vi.fn<() => Promise<number>>().mockResolvedValue(1),
    },
    tag: {
      findMany: vi
        .fn<() => Promise<Array<{ id: number; content: string }>>>()
        .mockResolvedValue([{ id: 5, content: '日常' }]),
    },
    readerClassificationSubmission: {
      findUnique: vi.fn<() => Promise<unknown>>().mockResolvedValue(null),
      create: vi
        .fn<() => Promise<{ scene: ReaderClassificationScene }>>()
        .mockResolvedValue({ scene: ReaderClassificationScene.FirstChapter }),
      groupBy: vi.fn<() => Promise<Array<unknown>>>().mockResolvedValue([]),
    },
  };
  db.$transaction.mockImplementation(async (arg: unknown) => {
    if (Array.isArray(arg)) {
      return Promise.all(arg);
    }
    if (typeof arg === 'function') {
      return (arg as (tx: typeof db) => Promise<unknown>)(db);
    }
    return undefined;
  });
  return db;
};

describe('Full AppModule E2E 契约与安全验收（10 域 48 端点）', () => {
  let app: NestNodeApplication | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
    vi.unstubAllEnvs();
  });

  const bootFullApp = async (options?: {
    readonly docsEnabled?: boolean;
    readonly db?: ReturnType<typeof createMockDb>;
  }) => {
    const db = options?.db ?? createMockDb();
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('DATABASE_URL', 'postgresql://e2e:e2e@127.0.0.1:5432/moelian_api_test');
    vi.stubEnv('JWT_SECRET', TEST_JWT_SECRET);
    vi.stubEnv('DOCS_ENABLED', options?.docsEnabled ? 'true' : 'false');
    vi.stubEnv('CLEANUP_CRON_ENABLED', 'false');
    vi.stubEnv('COS_URL', 'https://cdn.example.com');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(DB_CLIENT)
      .useValue(db)
      .compile();

    const adapter = new NodeAdapter({ trustProxy: 'loopback' });
    const instance = moduleRef.createNestApplication<NestNodeApplication>(adapter, {
      bodyParser: false,
    });
    configureApiApp(instance, instance.get(AppConfigService));
    await instance.init();
    app = instance;
    return { app: instance, db };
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

    await withDocs.close();
    app = undefined;

    const { app: withoutDocs } = await bootFullApp({ docsEnabled: false });
    expect((await withoutDocs.inject({ method: 'GET', url: '/openapi.json' })).statusCode).toBe(
      404,
    );
    expect((await withoutDocs.inject({ method: 'GET', url: '/docs' })).statusCode).toBe(404);
  });

  it('验证 feedback 413/415 流式拒收、3 次/10 分限流及管理端 private, no-store 响应头', async () => {
    const { app: instance } = await bootFullApp();

    // 415 禁压缩请求体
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

    // 413 超 16 KiB 流式上限
    const tooLargeRes = await instance.inject({
      method: 'POST',
      url: '/public/feedbacks',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ content: 'a'.repeat(17 * 1024) }),
    });
    expect(tooLargeRes.statusCode).toBe(413);
    expect(tooLargeRes.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    // 前 3 次合法提交成功返回 204，第 4 次触发限流返回 429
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

    // 后台反馈列表需登录，且返回 Cache-Control: private, no-store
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
    expect(listRes.json()).toMatchObject({ total: 1 });
  });

  it('验证 reader-classifications 4 KiB 上限、409 幂等冲突、5 次/10 分限流与 SuperAdmin 守卫', async () => {
    const db = createMockDb();
    db.$queryRaw.mockResolvedValue([]);
    const { app: instance } = await bootFullApp({ db });

    // 413 超 4 KiB 流式上限
    const tooLargeRes = await instance.inject({
      method: 'POST',
      url: '/public/reader-classifications',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ padding: 'x'.repeat(5 * 1024) }),
    });
    expect(tooLargeRes.statusCode).toBe(413);
    expect(tooLargeRes.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    // 第 1 次成功返回 FirstChapter
    const okRes = await instance.inject({
      method: 'POST',
      url: '/public/reader-classifications',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        workId: 1,
        chapterId: 10,
        genreTagIds: [5],
        requestId: TEST_REQUEST_UUID,
      }),
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json()).toEqual({ scene: 'FirstChapter' });

    // 第 2 次以同 requestId 提交不同题材 -> 409 REQUEST_ID_CONFLICT
    db.readerClassificationSubmission.findUnique.mockResolvedValueOnce({
      work_id: 1,
      chapter_id: 10,
      scene: ReaderClassificationScene.FirstChapter,
      ending_tag_id: null,
      Tags: [{ tag_id: 5 }],
    });
    const conflictRes = await instance.inject({
      method: 'POST',
      url: '/public/reader-classifications',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        workId: 1,
        chapterId: 10,
        genreTagIds: [6],
        requestId: TEST_REQUEST_UUID,
      }),
    });
    expect(conflictRes.statusCode).toBe(409);
    expect(conflictRes.json()).toMatchObject({ code: 'REQUEST_ID_CONFLICT' });

    // 再发 3 次打满 5 次/10 分限流后，第 6 次返回 429
    for (let index = 0; index < 3; index += 1) {
      const res = await instance.inject({
        method: 'POST',
        url: '/public/reader-classifications',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({
          workId: 1,
          chapterId: 10,
          genreTagIds: [5],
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
        workId: 1,
        chapterId: 10,
        genreTagIds: [5],
        requestId: '550e8400-e29b-41d4-a716-446655440099',
      }),
    });
    expect(throttledRes.statusCode).toBe(429);

    // 后台读者分类汇总携带 Cache-Control: private, no-store
    const normalToken = await signToken({ id: 2, username: 'editor', role: Role.Normal });
    const summaryRes = await instance.inject({
      method: 'GET',
      url: '/admin/works/1/reader-classifications',
      headers: { authorization: `Bearer ${normalToken}` },
    });
    expect(summaryRes.statusCode).toBe(200);
    expect(summaryRes.headers['cache-control']).toBe('private, no-store');
    expect(summaryRes.json()).toMatchObject({
      workId: 1,
      title: '全量契约测试作品',
      officialTags: ['日常'],
    });

    // 普通管理员访问 SuperAdmin 专属端点（publish-all & upload-batches）返回 403
    const publishForbidden = await instance.inject({
      method: 'POST',
      url: '/admin/works/1/publish-all',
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
      payload: JSON.stringify({ workId: 1, requestId: 'req-1' }),
    });
    expect(uploadForbidden.statusCode).toBe(403);
    expect(uploadForbidden.json()).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('验证全局请求体字节上限（/auth/login 16 KiB、/public/analytics/events 64 KiB 返回 413）与 oRPC 5xx 保留原始脱敏异常堆栈', async () => {
    const db = createMockDb();
    const { app: instance } = await bootFullApp({ db });

    // 1. POST /auth/login 超过 16 KiB 返回 413
    const hugeLogin = await instance.inject({
      method: 'POST',
      url: '/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ username: 'editor', password: 'x'.repeat(17 * 1024) }),
    });
    expect(hugeLogin.statusCode).toBe(413);
    expect(hugeLogin.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    // 2. POST /public/analytics/events 超过 64 KiB 返回 413
    const hugeAnalytics = await instance.inject({
      method: 'POST',
      url: '/public/analytics/events',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ padding: 'x'.repeat(65 * 1024) }),
    });
    expect(hugeAnalytics.statusCode).toBe(413);
    expect(hugeAnalytics.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    // 3. oRPC handler 抛出未捕获系统异常时，在包装成通用 500 前完整记录原始异常类、消息与堆栈（不重复记录）
    const logger = instance.get(AppLoggerService);
    const errorSpy = vi.spyOn(logger, 'error');
    const boom = new TypeError('unexpected db failure Bearer secret-runtime-token');
    db.feedback.findMany.mockRejectedValueOnce(boom);

    const token = await signToken({ id: 2, username: 'editor', role: Role.Normal });
    const crashRes = await instance.inject({
      method: 'GET',
      url: '/admin/feedbacks?page=1&limit=10',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(crashRes.statusCode).toBe(500);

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
    const db = createMockDb();
    const { app: instance } = await bootFullApp({ db });
    const logger = instance.get(AppLoggerService);
    const errorSpy = vi.spyOn(logger, 'error');

    // 1. 无体公开接口 POST /auth/logout 带 application/json 空体 -> 204
    const logoutRes = await instance.inject({
      method: 'POST',
      url: '/auth/logout',
      headers: { 'content-type': 'application/json' },
      payload: '',
    });
    expect(logoutRes.statusCode).toBe(204);

    // 2. 无体管理接口 POST /admin/works/1/publish-all 带 application/json 空体 -> 200
    const superAdminToken = await signToken({
      id: 1,
      username: 'admin',
      role: Role.SuperAdmin,
    });
    const publishRes = await instance.inject({
      method: 'POST',
      url: '/admin/works/1/publish-all',
      headers: {
        authorization: `Bearer ${superAdminToken}`,
        'content-type': 'application/json',
      },
      payload: '',
    });
    expect(publishRes.statusCode).toBe(200);
    expect(publishRes.json()).toEqual({ published: 1, skipped: 0 });

    // 3. 需体非严格路由 POST /admin/works 带 application/json 空体 -> 400 BAD_REQUEST（不抛 500）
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

    // 4. 需体严格路由 POST /admin/upload-batches 带 application/json 空体 -> 400 BAD_REQUEST（不抛 500）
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
