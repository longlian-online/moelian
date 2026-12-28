import { NodeAdapter } from '@nestjs/platform-node';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import bcrypt from 'bcrypt';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { sanitizeLogValue } from '#infra/observability/log-sanitizer.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { DEFAULT_JOB_LOCK_TTL_SEC } from '#infra/scheduler/job-registry.service.ts';
import type { AuthAdmin } from '#infra/security/auth.decorators.ts';
import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { EXPECTED_OPERATIONS } from '@moelian/contracts/testing';
import { USER_SESSION_COOKIE } from '@moelian/contracts/user';
import {
  AccountStatus,
  ContentType,
  LengthType,
  PublishStatus,
  ResourceStatus,
  ResourceType,
  SerialStatus,
  TagKind,
} from '@moelian/db';

import { AppModule, configureApiApp } from '../../src/app.module.ts';
import { signTestAccessToken } from '../helpers/auth.ts';
import { createInMemoryFakeStorage } from '../helpers/fake-storage.ts';
import { createPgliteTestDb } from '../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../helpers/pglite-db.ts';

const TEST_JWT_SECRET = 'full-contract-e2e-jwt-secret-at-least-32-characters';
const TEST_REQUEST_UUID = '550e8400-e29b-41d4-a716-446655440001';
const REFRESH_COOKIE_PATTERN = /moelian_refresh=([^;]+)/;
const USER_SESSION_COOKIE_PATTERN = new RegExp(`${USER_SESSION_COOKIE}=([^;]+)`);

const signToken = (admin: AuthAdmin): Promise<string> =>
  signTestAccessToken(admin, TEST_JWT_SECRET);

const extractRefreshCookie = (headers: {
  'set-cookie'?: string | number | Array<string>;
}): string | undefined => {
  const raw = headers['set-cookie'];
  const headerStr = Array.isArray(raw) ? raw.join('; ') : typeof raw === 'string' ? raw : '';
  return REFRESH_COOKIE_PATTERN.exec(headerStr)?.[1];
};

describe('Full AppModule E2E 契约与安全验收（PGlite 真实库）', () => {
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

  const bootFullApp = async (options?: {
    docsEnabled?: boolean;
    storage?: ObjectStorageService;
  }) => {
    vi.stubEnv('NODE_ENV', 'test');
    vi.stubEnv('DATABASE_URL', 'postgresql://e2e:e2e@127.0.0.1:5432/moelian_api_test');
    vi.stubEnv('JWT_SECRET', TEST_JWT_SECRET);
    vi.stubEnv('DOCS_ENABLED', options?.docsEnabled ? 'true' : 'false');
    vi.stubEnv('CRON_ENABLED', 'false');
    vi.stubEnv('COS_URL', 'https://cdn.example.com');

    const builder = Test.createTestingModule({
      imports: [AppModule.forRoot()],
    })
      .overrideProvider(DB_CLIENT)
      .useValue(testDb.db);
    if (options?.storage) {
      builder.overrideProvider(ObjectStorageService).useValue(options.storage);
    }
    const moduleRef = await builder.compile();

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
        size: 100n,
        status: ResourceStatus.Active,
      },
    });
    const product2 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/e2e/c2/',
        size: 100n,
        status: ResourceStatus.Active,
      },
    });
    const tagDaily = await testDb.db.tag.create({
      data: { name: '日常', kind: TagKind.Genre },
    });
    const tagOther = await testDb.db.tag.create({
      data: { name: '冒险', kind: TagKind.Genre },
    });
    const tagHe = await testDb.db.tag.create({
      data: { name: 'HE', kind: TagKind.Ending },
    });
    const work = await testDb.db.work.create({
      data: {
        title: '全量契约测试作品',
        content_type: ContentType.Manga,
        author: '作者',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
        published_at: new Date('2026-11-30T10:00:00.000Z'),
        last_chapter_published_at: new Date('2026-11-30T10:00:00.000Z'),
      },
    });
    await testDb.db.workTag.create({
      data: { work_id: work.id, tag_id: tagDaily.id },
    });
    const ch1 = await testDb.db.chapter.create({
      data: {
        work_id: work.id,
        sort_order: 1,
        title: '第一话',
        status: PublishStatus.Published,
        product_id: product1.id,
        published_at: new Date('2026-11-30T10:00:00.000Z'),
      },
    });
    const ch2 = await testDb.db.chapter.create({
      data: {
        work_id: work.id,
        sort_order: 2,
        title: '第二话',
        status: PublishStatus.Draft,
        product_id: product2.id,
      },
    });
    return { work, ch1, ch2, tagDaily, tagOther, tagHe };
  };

  it('装配全部业务域与完整 OpenAPI、Scalar 开关及健康探针', async () => {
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
    expect(operationCount).toBe(EXPECTED_OPERATIONS.length);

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

  it('验证 feedback 413/415 流式拒收、3 次/10 分限流、真实落库筛选及管理端 private, no-store 响应头', async () => {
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
        payload: JSON.stringify({
          content: `第 ${attempt + 1} 条测试反馈内容`,
          ...(attempt === 0 ? { contact: 'reader@example.com' } : {}),
        }),
      });
      expect(okRes.statusCode).toBe(204);
    }

    const throttledRes = await instance.inject({
      method: 'POST',
      url: '/public/feedbacks',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost:3000',
      },
      payload: JSON.stringify({ content: '第 4 条触发限流的反馈内容' }),
    });
    expect(throttledRes.statusCode).toBe(429);
    expect(Number(throttledRes.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    const exposeHeaders = throttledRes.headers['access-control-expose-headers'] ?? '';
    expect(exposeHeaders).toContain('Retry-After');
    expect(exposeHeaders).toContain('X-Request-Id');
    const throttledBody = throttledRes.json<{
      code: string;
      data?: { retryAfterSeconds?: number };
    }>();
    expect(throttledBody.code).toBe('TOO_MANY_REQUESTS');
    expect(throttledBody.data?.retryAfterSeconds).toBeGreaterThanOrEqual(1);

    const unauthRes = await instance.inject({ method: 'GET', url: '/admin/feedbacks' });
    expect(unauthRes.statusCode).toBe(401);

    const token = await signToken({ id: 2, username: 'editor' });
    const listRes = await instance.inject({
      method: 'GET',
      url: '/admin/feedbacks?page=1&limit=10&hasContact=true',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.headers['cache-control']).toBe('private, no-store');
    expect(listRes.json()).toMatchObject({ total: 1 });
  });

  it('验证 reader-classifications 4 KiB 上限、结构化标签、adopted 标记、409 冲突与去角色后管理端点放行', async () => {
    const { work, ch1, ch2, tagDaily, tagOther } = await seedWorkWithChapters();
    await testDb.db.chapter.update({
      where: { id: ch2.id },
      data: { status: PublishStatus.Published, published_at: new Date('2026-12-01T00:00:00.000Z') },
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

    const adminToken = await signToken({ id: 2, username: 'editor' });
    const summaryRes = await instance.inject({
      method: 'GET',
      url: `/admin/works/${work.id}/reader-classifications`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(summaryRes.statusCode).toBe(200);
    expect(summaryRes.headers['cache-control']).toBe('private, no-store');
    expect(summaryRes.json()).toMatchObject({
      workId: work.id,
      title: '全量契约测试作品',
      officialTags: [{ id: tagDaily.id, name: '日常', kind: TagKind.Genre }],
      genres: [{ tagId: tagDaily.id, name: '日常', total: 4, adopted: true }],
      totals: { all: 4, firstChapter: 4 },
    });

    const publishAllRes = await instance.inject({
      method: 'POST',
      url: `/admin/works/${work.id}/chapters/publish-all`,
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({}),
    });
    expect(publishAllRes.statusCode).toBe(200);
    expect(publishAllRes.json()).toMatchObject({
      affectedCount: 0,
      skippedCount: 0,
      workStatus: PublishStatus.Published,
    });
  });

  it('验证 7 条 bodyLimit（含动态路径 /admin/works/{workId}/chapters/reorder 与 /auth/password）及 5xx 脱敏', async () => {
    const { app: instance } = await bootFullApp();
    const token = await signToken({ id: 2, username: 'editor' });

    const hugeLogin = await instance.inject({
      method: 'POST',
      url: '/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ username: 'editor', password: 'x'.repeat(17 * 1024) }),
    });
    expect(hugeLogin.statusCode).toBe(413);
    expect(hugeLogin.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    const hugePassword = await instance.inject({
      method: 'PATCH',
      url: '/auth/password',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({
        currentPassword: 'a',
        newPassword: 'x'.repeat(17 * 1024),
      }),
    });
    expect(hugePassword.statusCode).toBe(413);
    expect(hugePassword.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    const hugeReorder = await instance.inject({
      method: 'PUT',
      url: '/admin/works/1/chapters/reorder',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ chapterIds: Array.from({ length: 15_000 }, (_, i) => i + 1) }),
    });
    expect(hugeReorder.statusCode).toBe(413);
    expect(hugeReorder.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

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
    const loggedMeta = serverErrorCalls[0]?.[1] as { error?: unknown };
    expect(loggedMeta.error).toBe(boom);
    const sanitized = sanitizeLogValue(loggedMeta.error) as Record<string, unknown>;
    expect(sanitized.name).toBe('TypeError');
    expect(sanitized.message).toBe('unexpected db failure Bearer [REDACTED]');
    expect(sanitized.stack).toContain('TypeError');
    expect(sanitized.stack).not.toContain('secret-runtime-token');
  });

  it('验证核心闭环：账号改密/资料、管理员自保护、作品与章节批量/重排/自动下架、Pulse 与公开端终态契约', async () => {
    const passwordHash = await bcrypt.hash('InitPass1', 4);
    const admin = await testDb.db.admin.create({
      data: {
        username: 'chief_admin',
        nickname: '初始管理员',
        password: passwordHash,
        status: AccountStatus.Active,
      },
    });
    const { work, ch1, ch2, tagDaily, tagHe } = await seedWorkWithChapters();
    const { app: instance } = await bootFullApp();

    // 1. 登录双设备、资料编辑与改密（错密 400 + 正确 204 保留当前设备会话）
    const loginA = await instance.inject({
      method: 'POST',
      url: '/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ username: 'chief_admin', password: 'InitPass1' }),
    });
    expect(loginA.statusCode).toBe(200);
    const tokenA = loginA.json<{ accessToken: string }>().accessToken;
    const cookieA = extractRefreshCookie(loginA.headers);
    expect(cookieA).toBeTruthy();

    const loginB = await instance.inject({
      method: 'POST',
      url: '/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ username: 'chief_admin', password: 'InitPass1' }),
    });
    const cookieB = extractRefreshCookie(loginB.headers);

    const updateProfileRes = await instance.inject({
      method: 'PATCH',
      url: '/auth/me',
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ nickname: '更新后的昵称', avatarId: null }),
    });
    expect(updateProfileRes.statusCode).toBe(200);
    expect(updateProfileRes.json()).toMatchObject({
      id: admin.id,
      username: 'chief_admin',
      nickname: '更新后的昵称',
      avatarUrl: null,
    });

    const badPwdRes = await instance.inject({
      method: 'PATCH',
      url: '/auth/password',
      headers: {
        authorization: `Bearer ${tokenA}`,
        cookie: `moelian_refresh=${cookieA}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ currentPassword: 'Wrong1234', newPassword: 'NewPass99' }),
    });
    expect(badPwdRes.statusCode).toBe(400);
    expect(badPwdRes.json()).toMatchObject({ code: 'CURRENT_PASSWORD_INVALID' });

    const okPwdRes = await instance.inject({
      method: 'PATCH',
      url: '/auth/password',
      headers: {
        authorization: `Bearer ${tokenA}`,
        cookie: `moelian_refresh=${cookieA}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ currentPassword: 'InitPass1', newPassword: 'NewPass99' }),
    });
    expect(okPwdRes.statusCode).toBe(204);

    expect(
      (
        await instance.inject({
          method: 'POST',
          url: '/auth/refresh',
          headers: { cookie: `moelian_refresh=${cookieB}` },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await instance.inject({
          method: 'POST',
          url: '/auth/refresh',
          headers: { cookie: `moelian_refresh=${cookieA}` },
        })
      ).statusCode,
    ).toBe(200);

    // 2. 管理员自保护 403
    const selfDisable = await instance.inject({
      method: 'PATCH',
      url: `/admin/admins/${admin.id}/status`,
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ status: AccountStatus.Disabled }),
    });
    expect(selfDisable.statusCode).toBe(403);
    expect(selfDisable.json()).toMatchObject({ code: 'ADMIN_SELF_ACTION_FORBIDDEN' });

    // 3. Analytics Pulse 反映 1 话可发草稿
    const pulseRes = await instance.inject({
      method: 'GET',
      url: '/admin/analytics/pulse',
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(pulseRes.statusCode).toBe(200);
    expect(pulseRes.json()).toEqual({ readyDraftChapterCount: 1, worksWithReadyDraftCount: 1 });

    // 4. 作品 applyTag + 章节重排 + 末话下架自动同步作品降为 Draft
    const applyTagRes = await instance.inject({
      method: 'PATCH',
      url: `/admin/works/${work.id}/tags/apply`,
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ action: 'setEnding', tagId: tagHe.id }),
    });
    expect(applyTagRes.statusCode).toBe(200);
    expect(applyTagRes.json()).toEqual({
      tags: [
        { id: tagDaily.id, name: '日常', kind: TagKind.Genre },
        { id: tagHe.id, name: 'HE', kind: TagKind.Ending },
      ],
    });

    const reorderRes = await instance.inject({
      method: 'PUT',
      url: `/admin/works/${work.id}/chapters/reorder`,
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ chapterIds: [ch2.id, ch1.id] }),
    });
    expect(reorderRes.statusCode).toBe(204);

    // 公开端终态契约校验（作品列表、详情、热榜、联想、sitemap、标签，且静态路径不被 {id} 抢占）
    const publicWorksRes = await instance.inject({
      method: 'GET',
      url: '/public/works?contentType=Manga&sortType=UPDATE&page=1&limit=10',
    });
    expect(publicWorksRes.statusCode).toBe(200);
    expect(publicWorksRes.json()).toMatchObject({
      total: 1,
      items: [
        {
          id: work.id,
          title: '全量契约测试作品',
          coverUrl: null,
          publishedChapterCount: 1,
          lastChapterSortOrder: 2,
        },
      ],
    });

    const publicPopularRes = await instance.inject({
      method: 'GET',
      url: '/public/works/popular?limit=5',
    });
    expect(publicPopularRes.statusCode).toBe(200);
    expect(publicPopularRes.json()).toMatchObject([
      {
        id: work.id,
        title: '全量契约测试作品',
        publishedChapterCount: 1,
      },
    ]);

    const publicSuggestRes = await instance.inject({
      method: 'GET',
      url: `/public/works/suggest?key=${encodeURIComponent('全量契约')}`,
    });
    expect(publicSuggestRes.statusCode).toBe(200);
    expect(publicSuggestRes.json()).toEqual([
      {
        id: work.id,
        title: '全量契约测试作品',
        author: '作者',
        group: null,
        coverUrl: null,
        contentType: ContentType.Manga,
      },
    ]);

    const publicSitemapRes = await instance.inject({ method: 'GET', url: '/public/sitemap' });
    expect(publicSitemapRes.statusCode).toBe(200);
    const sitemapBody = publicSitemapRes.json<{
      works: Array<{
        id: number;
        contentType: string;
        updatedAt: string;
        coverUrl?: string | null;
      }>;
      tags: Array<{ id: number; updatedAt: string }>;
    }>();
    expect(sitemapBody.works).toMatchObject([
      {
        id: work.id,
        contentType: ContentType.Manga,
        coverUrl: null,
      },
    ]);
    expect(sitemapBody.tags.map((item) => item.id)).toContain(tagDaily.id);

    const publicDetailRes = await instance.inject({
      method: 'GET',
      url: `/public/works/${work.id}`,
    });
    expect(publicDetailRes.statusCode).toBe(200);
    const detailBody = publicDetailRes.json<{
      publishedAt?: string | null;
      updatedAt?: string;
    }>();
    expect(typeof detailBody.publishedAt).toBe('string');
    expect(typeof detailBody.updatedAt).toBe('string');
    expect(detailBody).toMatchObject({
      id: work.id,
      publishedChapterCount: 1,
      lastChapterTitle: '第一话',
      tags: [
        { id: tagDaily.id, name: '日常', kind: TagKind.Genre },
        { id: tagHe.id, name: 'HE', kind: TagKind.Ending },
      ],
      chapters: [{ id: ch1.id, sortOrder: 2, title: '第一话' }],
    });

    const publicTagsRes = await instance.inject({ method: 'GET', url: '/public/tags' });
    expect(publicTagsRes.statusCode).toBe(200);
    expect(publicTagsRes.json()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: tagDaily.id,
          name: '日常',
          kind: TagKind.Genre,
          workTotal: 1,
        }),
      ]),
    );

    const retiredRecommendRes = await instance.inject({
      method: 'GET',
      url: `/public/works/${work.id}/recommendations?limit=5`,
    });
    expect(retiredRecommendRes.statusCode).toBe(404);

    // 下架最后 1 话触发作品自动降为 Draft，随后 batch-delete 清理草稿
    const unpublishLastRes = await instance.inject({
      method: 'PATCH',
      url: `/admin/works/${work.id}/chapters/status`,
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ chapterIds: [ch1.id], status: PublishStatus.Draft }),
    });
    expect(unpublishLastRes.statusCode).toBe(200);
    expect(unpublishLastRes.json()).toEqual({
      affectedCount: 1,
      skippedCount: 0,
      workAutoUnpublished: true,
      workStatus: PublishStatus.Draft,
      lastChapterPublishedAt: null,
    });

    const batchDeleteRes = await instance.inject({
      method: 'POST',
      url: `/admin/works/${work.id}/chapters/batch-delete`,
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ chapterIds: [ch2.id] }),
    });
    expect(batchDeleteRes.statusCode).toBe(200);
    expect(batchDeleteRes.json()).toMatchObject({
      deletedCount: 1,
      workStatus: PublishStatus.Draft,
    });

    // 5. 管理员末位保护 409、作品原子建改（PUT 省略 group 清空）与无已发布章禁止上架 409
    const otherToken = await signToken({ id: 999, username: 'other_actor' });
    const lastAdminDeleteRes = await instance.inject({
      method: 'DELETE',
      url: `/admin/admins/${admin.id}`,
      headers: { authorization: `Bearer ${otherToken}` },
    });
    expect(lastAdminDeleteRes.statusCode).toBe(409);
    expect(lastAdminDeleteRes.json()).toMatchObject({ code: 'LAST_ACTIVE_ADMIN_REQUIRED' });

    const createdWorkRes = await instance.inject({
      method: 'POST',
      url: '/admin/works',
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({
        title: 'HTTP新建作品',
        contentType: ContentType.Manga,
        author: '测试作者',
        group: '旧汉化组',
        lengthType: LengthType.Short,
        tagIds: [tagDaily.id],
      }),
    });
    expect(createdWorkRes.statusCode).toBe(201);
    const createdWorkId = createdWorkRes.json<{ id: number }>().id;

    const putClearGroupRes = await instance.inject({
      method: 'PUT',
      url: `/admin/works/${createdWorkId}`,
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({
        title: 'HTTP新建作品',
        contentType: ContentType.Manga,
        author: '测试作者',
        lengthType: LengthType.Short,
        serialStatus: SerialStatus.Serializing,
        coverId: null,
        tagIds: [tagDaily.id],
      }),
    });
    expect(putClearGroupRes.statusCode).toBe(204);
    const createdDetailRes = await instance.inject({
      method: 'GET',
      url: `/admin/works/${createdWorkId}`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(createdDetailRes.statusCode).toBe(200);
    expect(createdDetailRes.json()).toMatchObject({ group: null, description: '' });

    const publishEmptyWorkRes = await instance.inject({
      method: 'PATCH',
      url: `/admin/works/${createdWorkId}/status`,
      headers: {
        authorization: `Bearer ${tokenA}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ status: PublishStatus.Published }),
    });
    expect(publishEmptyWorkRes.statusCode).toBe(409);
    expect(publishEmptyWorkRes.json()).toMatchObject({ code: 'WORK_NO_PUBLISHED_CHAPTERS' });

    // 6. Analytics overview HTTP 往返与超 Int32 JWT sub 拦截 401
    const overviewRes = await instance.inject({
      method: 'GET',
      url: '/admin/analytics/overview?start=2026-11-30&end=2026-12-01',
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(overviewRes.statusCode).toBe(200);
    expect(overviewRes.json()).toMatchObject({
      classificationCount: 0,
      hotKeywords: [],
    });

    const overflowSubToken = await signToken({ id: 2_147_483_648, username: 'overflow_admin' });
    const overflowRes = await instance.inject({
      method: 'GET',
      url: '/auth/me',
      headers: { authorization: `Bearer ${overflowSubToken}` },
    });
    expect(overflowRes.statusCode).toBe(401);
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

    const adminToken = await signToken({ id: 1, username: 'admin' });
    const publishRes = await instance.inject({
      method: 'POST',
      url: `/admin/works/${work.id}/chapters/publish-all`,
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      payload: '',
    });
    expect(publishRes.statusCode).toBe(200);
    expect(publishRes.json()).toMatchObject({
      affectedCount: 1,
      skippedCount: 0,
      workAutoUnpublished: false,
      workStatus: PublishStatus.Published,
    });

    const emptyWorkRes = await instance.inject({
      method: 'POST',
      url: '/admin/works',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      payload: '',
    });
    expect(emptyWorkRes.statusCode).toBe(400);
    expect(emptyWorkRes.json()).toMatchObject({ code: 'BAD_REQUEST' });

    const emptyUploadInitRes = await instance.inject({
      method: 'POST',
      url: '/admin/works/1/chapters/uploads',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      payload: '',
    });
    expect(emptyUploadInitRes.statusCode).toBe(400);
    expect(emptyUploadInitRes.json()).toMatchObject({ code: 'BAD_REQUEST' });

    const retiredStagingRes = await instance.inject({
      method: 'POST',
      url: '/admin/staging-units',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      payload: '{}',
    });
    expect(retiredStagingRes.statusCode).toBe(404);

    const retiredBatchRes = await instance.inject({
      method: 'POST',
      url: '/admin/upload-batches',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      payload: '{}',
    });
    expect(retiredBatchRes.statusCode).toBe(404);

    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('覆盖 resources.verify、单作直传（initUpload / presignUpload / commitUpload）、单章替换、小说在线改字 COW 与 512KB 流式 413 限制', async () => {
    const { storage, objects } = createInMemoryFakeStorage();
    const { app: instance } = await bootFullApp({ storage });
    const admin = await testDb.db.admin.create({
      data: {
        username: 'direct_upload_admin',
        nickname: '直传站务',
        password: 'hash',
        status: AccountStatus.Active,
      },
    });
    const token = await signToken({ id: admin.id, username: admin.username });
    const jsonHeaders = {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    };

    // 1. 单图直传创建与 verify 核验（未上传 400 -> 写对象后 200）
    const createRes = await instance.inject({
      method: 'POST',
      url: '/admin/resources',
      headers: jsonHeaders,
      payload: JSON.stringify({ type: 'Cover', ext: 'webp', size: 256 }),
    });
    expect(createRes.statusCode).toBe(201);
    const createdResource = createRes.json<{ id: number; url: string }>();

    const verifyMissing = await instance.inject({
      method: 'POST',
      url: `/admin/resources/${createdResource.id}/verify`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(verifyMissing.statusCode).toBe(400);
    expect(verifyMissing.json()).toMatchObject({ code: 'RESOURCE_NOT_UPLOADED' });

    const storedRes = await testDb.db.resource.findUnique({ where: { id: createdResource.id } });
    expect(storedRes?.key).toBeTruthy();
    objects.set(storedRes?.key ?? '', new Uint8Array(256));

    const verifyOk = await instance.inject({
      method: 'POST',
      url: `/admin/resources/${createdResource.id}/verify`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(verifyOk.statusCode).toBe(200);
    expect(verifyOk.json()).toMatchObject({ id: createdResource.id, verified: true });

    const mangaWork = await testDb.db.work.create({
      data: {
        title: 'E2E 直传漫画',
        content_type: ContentType.Manga,
        author: '作者',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Draft,
      },
    });
    const novelWork = await testDb.db.work.create({
      data: {
        title: 'E2E 直传小说',
        content_type: ContentType.Novel,
        author: '作者',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Draft,
      },
    });

    // 2. 漫画直传全链路（initUpload -> presignUpload -> commitUpload）
    const mangaFiles = [
      { storageName: '000001.webp', size: 128 },
      { storageName: '000002.webp', size: 256 },
    ];
    const initRes = await instance.inject({
      method: 'POST',
      url: `/admin/works/${mangaWork.id}/chapters/uploads`,
      headers: jsonHeaders,
      payload: JSON.stringify({ title: '直传第一话', files: mangaFiles }),
    });
    expect(initRes.statusCode).toBe(201);
    const initBody = initRes.json<{
      resourceId: number;
      originalProductId: number | null;
      files: Array<{ storageName: string; size: number; url: string }>;
    }>();
    expect(initBody.originalProductId).toBeNull();
    expect(initBody.files).toHaveLength(2);

    const presignRes = await instance.inject({
      method: 'POST',
      url: `/admin/works/${mangaWork.id}/chapters/uploads/${initBody.resourceId}/presign`,
      headers: jsonHeaders,
      payload: JSON.stringify({ storageNames: ['000002.webp'] }),
    });
    expect(presignRes.statusCode).toBe(200);
    expect(presignRes.json()).toMatchObject({
      resourceId: initBody.resourceId,
      files: [{ storageName: '000002.webp' }],
    });

    const mangaRes = await testDb.db.resource.findUnique({ where: { id: initBody.resourceId } });
    const mangaPrefix = mangaRes?.key ?? '';
    expect(mangaPrefix.startsWith(`ExtractManga/work-${mangaWork.id}/`)).toBe(true);
    objects.set(`${mangaPrefix}000001.webp`, new Uint8Array(128));
    objects.set(`${mangaPrefix}000002.webp`, new Uint8Array(256));

    const commitRes = await instance.inject({
      method: 'POST',
      url: `/admin/works/${mangaWork.id}/chapters/uploads/${initBody.resourceId}/commit`,
      headers: jsonHeaders,
      payload: JSON.stringify({
        title: '直传第一话',
        files: mangaFiles,
        autoPublish: true,
        publishWork: true,
      }),
    });
    expect(commitRes.statusCode).toBe(200);
    const committed = commitRes.json<{
      chapterId: number;
      chapterStatus: string;
      workStatus: string;
      pageCount: number | null;
    }>();
    expect(committed).toMatchObject({
      chapterStatus: PublishStatus.Published,
      workStatus: PublishStatus.Published,
      pageCount: 2,
    });

    // 3. 单章替换与并发 originalProductId 冲突检查
    const replaceFiles = [{ storageName: '000001.webp', size: 96 }];
    const replaceInitRes = await instance.inject({
      method: 'POST',
      url: `/admin/works/${mangaWork.id}/chapters/uploads`,
      headers: jsonHeaders,
      payload: JSON.stringify({ targetChapterId: committed.chapterId, files: replaceFiles }),
    });
    expect(replaceInitRes.statusCode).toBe(201);
    const replaceInit = replaceInitRes.json<{
      resourceId: number;
      originalProductId: number | null;
    }>();
    expect(replaceInit.originalProductId).toBe(initBody.resourceId);

    const replaceResRow = await testDb.db.resource.findUnique({
      where: { id: replaceInit.resourceId },
    });
    objects.set(`${replaceResRow?.key ?? ''}000001.webp`, new Uint8Array(96));

    const staleCommitRes = await instance.inject({
      method: 'POST',
      url: `/admin/works/${mangaWork.id}/chapters/uploads/${replaceInit.resourceId}/commit`,
      headers: jsonHeaders,
      payload: JSON.stringify({
        targetChapterId: committed.chapterId,
        originalProductId: initBody.resourceId + 999,
        files: replaceFiles,
      }),
    });
    expect(staleCommitRes.statusCode).toBe(409);
    expect(staleCommitRes.json()).toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });

    const replaceCommitRes = await instance.inject({
      method: 'POST',
      url: `/admin/works/${mangaWork.id}/chapters/uploads/${replaceInit.resourceId}/commit`,
      headers: jsonHeaders,
      payload: JSON.stringify({
        targetChapterId: committed.chapterId,
        originalProductId: replaceInit.originalProductId,
        files: replaceFiles,
      }),
    });
    expect(replaceCommitRes.statusCode).toBe(200);
    expect(replaceCommitRes.json()).toMatchObject({
      chapterId: committed.chapterId,
      title: '直传第一话',
      pageCount: 1,
      chapterStatus: PublishStatus.Published,
    });
    const replacedOldResource = await testDb.db.resource.findUnique({
      where: { id: initBody.resourceId },
    });
    expect(replacedOldResource?.status).toBe(ResourceStatus.Pending);

    // 4. 小说直传 -> 预览透出 imageKey -> 已入库在线改字 COW -> 公开阅读直出
    const encoder = new TextEncoder();
    const novelIndexBytes = encoder.encode(
      JSON.stringify([
        { type: 'text', content: '直传小说正文' },
        { type: 'img', url: 'placeholder_1' },
      ]),
    );
    const novelFiles = [
      { storageName: 'index.json', size: novelIndexBytes.byteLength },
      { storageName: 'placeholder_1.webp', size: 150 },
    ];
    const novelInitRes = await instance.inject({
      method: 'POST',
      url: `/admin/works/${novelWork.id}/chapters/uploads`,
      headers: jsonHeaders,
      payload: JSON.stringify({ title: '直传第一章', files: novelFiles }),
    });
    expect(novelInitRes.statusCode).toBe(201);
    const novelInit = novelInitRes.json<{ resourceId: number }>();
    const novelResRow = await testDb.db.resource.findUnique({
      where: { id: novelInit.resourceId },
    });
    objects.set(`${novelResRow?.key ?? ''}index.json`, novelIndexBytes);
    objects.set(`${novelResRow?.key ?? ''}placeholder_1.webp`, new Uint8Array(150));

    const novelCommitRes = await instance.inject({
      method: 'POST',
      url: `/admin/works/${novelWork.id}/chapters/uploads/${novelInit.resourceId}/commit`,
      headers: jsonHeaders,
      payload: JSON.stringify({
        title: '直传第一章',
        files: novelFiles,
        autoPublish: true,
        publishWork: true,
      }),
    });
    expect(novelCommitRes.statusCode).toBe(200);
    const novelCommitted = novelCommitRes.json<{ chapterId: number; wordCount: number | null }>();
    expect(novelCommitted.wordCount).toBe(6);

    const previewRes = await instance.inject({
      method: 'GET',
      url: `/admin/chapters/${novelCommitted.chapterId}/preview`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(previewRes.statusCode).toBe(200);
    expect(previewRes.json()).toMatchObject({
      contentType: ContentType.Novel,
      blocks: [
        { type: 'text', content: '直传小说正文' },
        { type: 'img', imageKey: 'placeholder_1' },
      ],
    });

    const chapterEditRes = await instance.inject({
      method: 'PUT',
      url: `/admin/chapters/${novelCommitted.chapterId}/novel-index`,
      headers: jsonHeaders,
      payload: JSON.stringify({
        blocks: [
          { type: 'text', content: '已入库在线改字后的正文' },
          { type: 'img', url: 'placeholder_1' },
        ],
      }),
    });
    expect(chapterEditRes.statusCode).toBe(200);
    const chapterEdited = chapterEditRes.json<{
      chapterId: number;
      wordCount: number;
      productId: number;
    }>();
    expect(chapterEdited.wordCount).toBe(11);
    expect(chapterEdited.productId).not.toBe(novelInit.resourceId);
    const oldNovelProd = await testDb.db.resource.findUnique({
      where: { id: novelInit.resourceId },
    });
    expect(oldNovelProd?.status).toBe(ResourceStatus.Pending);

    const editedNovelProd = await testDb.db.resource.findUnique({
      where: { id: chapterEdited.productId },
    });
    const publicContentRes = await instance.inject({
      method: 'GET',
      url: `/public/chapters/${novelCommitted.chapterId}/content`,
    });
    expect(publicContentRes.statusCode).toBe(200);
    expect(publicContentRes.json()).toMatchObject({
      chapterId: novelCommitted.chapterId,
      contentType: ContentType.Novel,
      novel: {
        blocks: [
          { type: 'text', content: '已入库在线改字后的正文' },
          {
            type: 'img',
            url: `https://cdn.example.com/${editedNovelProd?.key ?? ''}placeholder_1.webp`,
          },
        ],
      },
    });

    // 5. POST /admin/works/{workId}/chapters/uploads 超 512KB 流式 413 拦截
    const oversizedInitRes = await instance.inject({
      method: 'POST',
      url: `/admin/works/${mangaWork.id}/chapters/uploads`,
      headers: {
        ...jsonHeaders,
        'content-length': String(512 * 1024 + 1),
      },
      payload: '{}',
    });
    expect(oversizedInitRes.statusCode).toBe(413);
    expect(oversizedInitRes.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    // 投稿中心需要可信来源和读者会话，公开分区允许匿名浏览。
    const createDraftRequest = {
      method: 'POST',
      url: '/user/submissions/works',
      payload: {
        title: '试稿',
        author: '作者',
        description: '',
        lengthType: 'Short',
        contentType: 'Novel',
        group: null,
        serialStatus: 'Serializing',
        tagIds: [],
      },
    } as const;
    expect((await instance.inject(createDraftRequest)).statusCode).toBe(403);
    const guestDashboard = await instance.inject({
      method: 'GET',
      url: '/user/submissions',
      headers: { origin: 'http://localhost:3000' },
    });
    expect(guestDashboard.statusCode).toBe(401);
    const publicSubmissions = await instance.inject({
      method: 'GET',
      url: '/public/works?collection=submissions&contentType=Novel&sortType=UPDATE&page=1&limit=10',
    });
    expect(publicSubmissions.statusCode).toBe(200);
    expect(publicSubmissions.json()).toMatchObject({ total: 0 });
    const moderation = await instance.inject({
      method: 'GET',
      url: '/admin/submissions?tab=pending&page=1',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(moderation.statusCode).toBe(200);
    expect(moderation.json()).toMatchObject({ works: [], more: false });
    // 6. 管理端任务列表与手动触发
    const jobsListRes = await instance.inject({
      method: 'GET',
      url: '/admin/jobs',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(jobsListRes.statusCode).toBe(200);
    expect(jobsListRes.json()).toEqual([
      {
        name: 'cleanup.expired_resources',
        ttlSec: DEFAULT_JOB_LOCK_TTL_SEC,
        allowManualTrigger: true,
      },
      {
        name: 'cleanup.expired_sessions',
        ttlSec: DEFAULT_JOB_LOCK_TTL_SEC,
        allowManualTrigger: true,
      },
      {
        name: 'cleanup.expired_user_sessions',
        ttlSec: DEFAULT_JOB_LOCK_TTL_SEC,
        allowManualTrigger: true,
      },
      {
        name: 'recommendation.heat_refresh',
        ttlSec: DEFAULT_JOB_LOCK_TTL_SEC,
        allowManualTrigger: true,
      },
      {
        name: 'recommendation.metrics_refresh',
        ttlSec: DEFAULT_JOB_LOCK_TTL_SEC,
        allowManualTrigger: true,
      },
      { name: 'work-metrics.daily', ttlSec: DEFAULT_JOB_LOCK_TTL_SEC, allowManualTrigger: true },
      { name: 'work-metrics.hourly', ttlSec: DEFAULT_JOB_LOCK_TTL_SEC, allowManualTrigger: true },
      { name: 'work-metrics.weekly', ttlSec: DEFAULT_JOB_LOCK_TTL_SEC, allowManualTrigger: true },
    ]);

    const dailyTriggerRes = await instance.inject({
      method: 'POST',
      url: '/admin/jobs/work-metrics.daily/trigger',
      headers: jsonHeaders,
      payload: JSON.stringify({ runAt: '2026-12-01T16:10:00.000Z' }),
    });
    expect(dailyTriggerRes.statusCode).toBe(200);
    expect(dailyTriggerRes.json()).toMatchObject({
      jobName: 'work-metrics.daily',
      status: 'completed',
      result: { statDate: '2026-12-01' },
    });

    const weeklyTriggerRes = await instance.inject({
      method: 'POST',
      url: '/admin/jobs/work-metrics.weekly/trigger',
      headers: jsonHeaders,
      payload: JSON.stringify({ runAt: '2026-12-06T16:15:00.000Z' }),
    });
    expect(weeklyTriggerRes.statusCode).toBe(200);
    expect(weeklyTriggerRes.json()).toMatchObject({
      jobName: 'work-metrics.weekly',
      status: 'completed',
      result: { statWeek: '2026-11-30' },
    });

    const emptyTriggerRes = await instance.inject({
      method: 'POST',
      url: '/admin/jobs/work-metrics.hourly/trigger',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(emptyTriggerRes.statusCode).toBe(200);
    const emptyTriggerBody = emptyTriggerRes.json<{
      jobName: string;
      status: string;
      result: { workCount: number; statHour: string };
    }>();
    expect(emptyTriggerBody.jobName).toBe('work-metrics.hourly');
    expect(emptyTriggerBody.status).toBe('completed');
    expect(typeof emptyTriggerBody.result.workCount).toBe('number');
    expect(typeof emptyTriggerBody.result.statHour).toBe('string');

    const explicitRunAt = '2026-11-30T11:05:00.000Z';
    const explicitTriggerRes = await instance.inject({
      method: 'POST',
      url: '/admin/jobs/work-metrics.hourly/trigger',
      headers: jsonHeaders,
      payload: JSON.stringify({ runAt: explicitRunAt }),
    });
    expect(explicitTriggerRes.statusCode).toBe(200);
    expect(explicitTriggerRes.json()).toMatchObject({
      jobName: 'work-metrics.hourly',
      runAt: explicitRunAt,
      status: 'completed',
      result: { statHour: '2026-11-30T10:00:00.000Z' },
    });

    const invalidRunAtRes = await instance.inject({
      method: 'POST',
      url: '/admin/jobs/work-metrics.hourly/trigger',
      headers: jsonHeaders,
      payload: JSON.stringify({ runAt: 'not-an-iso-datetime' }),
    });
    expect(invalidRunAtRes.statusCode).toBe(400);

    const missingJobRes = await instance.inject({
      method: 'POST',
      url: '/admin/jobs/unknown.job/trigger',
      headers: jsonHeaders,
      payload: '{}',
    });
    expect(missingJobRes.statusCode).toBe(404);

    // 7. 双路推荐公开流、不感兴趣排除与管理后台配置/历史回滚/沙盒预览/热度重算全链路
    const initialRecCfgRes = await instance.inject({
      method: 'GET',
      url: '/admin/recommendations/config',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(initialRecCfgRes.statusCode).toBe(200);
    const initialRecCfg = initialRecCfgRes.json<{
      activeVersion: number | null;
      config: { weights: { latest: number; hot: number }; hot: Record<string, unknown> };
    }>();
    expect(initialRecCfg.activeVersion).toBeNull();

    const updatedRecCfgPayload = {
      ...initialRecCfg.config,
      weights: { latest: 70, hot: 30 },
    };
    const updateRecCfgRes = await instance.inject({
      method: 'PUT',
      url: '/admin/recommendations/config',
      headers: jsonHeaders,
      payload: JSON.stringify({ config: updatedRecCfgPayload, note: 'E2E 调整最新路权重' }),
    });
    expect(updateRecCfgRes.statusCode).toBe(200);
    expect(updateRecCfgRes.json()).toMatchObject({
      activeVersion: 1,
      note: 'E2E 调整最新路权重',
    });

    const versionsRes = await instance.inject({
      method: 'GET',
      url: '/admin/recommendations/versions?page=1&limit=10',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(versionsRes.statusCode).toBe(200);
    expect(versionsRes.json()).toMatchObject({
      total: 1,
      items: [{ version: 1, isActive: true }],
    });

    const rollbackRes = await instance.inject({
      method: 'POST',
      url: '/admin/recommendations/versions/1/rollback',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(rollbackRes.statusCode).toBe(200);
    expect(rollbackRes.json()).toMatchObject({
      activeVersion: 2,
      note: '回滚至 v1',
    });

    const heatTriggerRes = await instance.inject({
      method: 'POST',
      url: '/admin/jobs/recommendation.heat_refresh/trigger',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(heatTriggerRes.statusCode).toBe(200);
    expect(heatTriggerRes.json()).toMatchObject({
      jobName: 'recommendation.heat_refresh',
      status: 'completed',
    });

    const previewFeedRes = await instance.inject({
      method: 'POST',
      url: '/admin/recommendations/preview/feed',
      headers: jsonHeaders,
      payload: JSON.stringify({ draftConfig: updatedRecCfgPayload, limit: 5 }),
    });
    expect(previewFeedRes.statusCode).toBe(200);

    const previewHotRes = await instance.inject({
      method: 'POST',
      url: '/admin/recommendations/preview/hot',
      headers: jsonHeaders,
      payload: JSON.stringify({ draftHotConfig: initialRecCfg.config.hot, limit: 10 }),
    });
    expect(previewHotRes.statusCode).toBe(200);

    const e2eVisitorId = '55555555-5555-4555-8555-555555555555';
    const publicFeedRes = await instance.inject({
      method: 'GET',
      url: `/public/recommendations/feed?limit=5&visitorId=${e2eVisitorId}`,
    });
    expect(publicFeedRes.statusCode).toBe(200);
    const publicFeedBody = publicFeedRes.json<{
      requestId: string;
      items: Array<{ work: { id: number }; position: number }>;
    }>();
    expect(publicFeedBody.items.length).toBeGreaterThan(0);

    const targetDismissId = publicFeedBody.items[0]?.work.id;
    expect(targetDismissId).toBeDefined();
    const dismissRes = await instance.inject({
      method: 'POST',
      url: '/public/recommendations/dismiss',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ visitorId: e2eVisitorId, workId: targetDismissId }),
    });
    expect(dismissRes.statusCode).toBe(204);

    const afterDismissFeedRes = await instance.inject({
      method: 'GET',
      url: `/public/recommendations/feed?limit=5&visitorId=${e2eVisitorId}`,
    });
    expect(afterDismissFeedRes.statusCode).toBe(200);
    const afterDismissIds = afterDismissFeedRes
      .json<{ items: Array<{ work: { id: number } }> }>()
      .items.map((item) => item.work.id);
    expect(afterDismissIds).not.toContain(targetDismissId);

    const batchEventId1 = '77777777-7777-4777-8777-777777777771';
    const batchEventId2 = '77777777-7777-4777-8777-777777777772';
    const batchAnalyticsRes = await instance.inject({
      method: 'POST',
      url: '/public/analytics/events/batch',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        events: [
          {
            kind: 'custom',
            eventId: batchEventId1,
            eventCode: 'moelian.rec_impression',
            workId: targetDismissId,
            properties: {
              requestId: publicFeedBody.requestId,
              recallSource: 'latest',
              position: 1,
            },
          },
          {
            kind: 'custom',
            eventId: batchEventId1,
            eventCode: 'moelian.rec_impression',
            workId: targetDismissId,
            properties: {
              requestId: publicFeedBody.requestId,
              recallSource: 'latest',
              position: 1,
            },
          },
          {
            kind: 'custom',
            eventId: batchEventId2,
            eventCode: 'moelian.rec_click',
            workId: targetDismissId,
            properties: {
              requestId: publicFeedBody.requestId,
              recallSource: 'latest',
              position: 1,
            },
          },
        ],
      }),
    });
    expect(batchAnalyticsRes.statusCode).toBe(204);
    expect(
      await testDb.db.analyticsEvent.count({
        where: { event_id: { in: [batchEventId1, batchEventId2] } },
      }),
    ).toBe(2);

    const emptyBatchRes = await instance.inject({
      method: 'POST',
      url: '/public/analytics/events/batch',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ events: [] }),
    });
    expect(emptyBatchRes.statusCode).toBe(400);

    // 登录读者推荐流（/user/recommendations/*）鉴权与主体验收
    const unauthUserFeed = await instance.inject({
      method: 'GET',
      url: '/user/recommendations/feed?limit=5',
    });
    expect(unauthUserFeed.statusCode).toBe(401);

    const readerPasswordHash = await bcrypt.hash('ReaderPass123!', 4);
    const reader = await testDb.db.user.create({
      data: {
        email: 'rec-reader@example.com',
        nickname: 'rec-reader',
        password_hash: readerPasswordHash,
        email_verified_at: new Date(),
        status: AccountStatus.Active,
      },
    });
    const readerLoginRes = await instance.inject({
      method: 'POST',
      url: '/user/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        account: 'rec-reader@example.com',
        password: 'ReaderPass123!',
      }),
    });
    expect(readerLoginRes.statusCode).toBe(200);
    const readerCookieRaw = readerLoginRes.headers['set-cookie'];
    const readerCookieStr = Array.isArray(readerCookieRaw)
      ? readerCookieRaw.join('; ')
      : typeof readerCookieRaw === 'string'
        ? readerCookieRaw
        : '';
    const readerSessionToken = USER_SESSION_COOKIE_PATTERN.exec(readerCookieStr)?.[1];
    expect(readerSessionToken).toBeDefined();

    const readerHeaders = {
      cookie: USER_SESSION_COOKIE + '=' + readerSessionToken,
      origin: 'http://localhost:3000',
    };
    const request = { ...createDraftRequest, headers: readerHeaders };
    expect((await instance.inject(request)).statusCode).toBe(403);
    const access = await instance.inject({
      method: 'POST',
      url: '/admin/submissions/users/' + reader.id + '/access',
      headers: jsonHeaders,
      payload: JSON.stringify({ enabled: true }),
    });
    expect(access.statusCode).toBe(204);
    const createdDraft = await instance.inject(request);
    expect(createdDraft.statusCode).toBe(200);
    const { id: workId } = createdDraft.json<{ id: number }>();
    expect(workId).toBeGreaterThan(0);
    expect(createdDraft.json()).toEqual({ id: workId });
    const edited = await instance.inject({
      ...request,
      method: 'PATCH',
      url: request.url + '/' + workId,
      payload: { ...request.payload, title: '修改后的稿件' },
    });
    expect(edited.json()).toEqual({ id: workId });
    const detail = await instance.inject({
      method: 'GET',
      url: '/user/submissions?workId=' + workId,
      headers: readerHeaders,
    });
    expect(detail.json()).toMatchObject({
      works: [{ id: workId, title: '修改后的稿件' }],
      accounts: [],
    });
    const noContent = await instance.inject({
      method: 'POST',
      url: request.url + '/' + workId + '/submit',
      headers: readerHeaders,
    });
    expect(noContent.statusCode).toBe(400);

    const userFeedRes = await instance.inject({
      method: 'GET',
      url: '/user/recommendations/feed?limit=5',
      headers: { cookie: `${USER_SESSION_COOKIE}=${readerSessionToken}` },
    });
    expect(userFeedRes.statusCode).toBe(200);
    const userFeedIds = userFeedRes
      .json<{ items: Array<{ work: { id: number } }> }>()
      .items.map((item) => item.work.id);
    expect(userFeedIds).toContain(targetDismissId);

    const userDismissRes = await instance.inject({
      method: 'POST',
      url: '/user/recommendations/dismiss',
      headers: {
        'content-type': 'application/json',
        cookie: `${USER_SESSION_COOKIE}=${readerSessionToken}`,
        origin: 'http://localhost:3000',
      },
      payload: JSON.stringify({ workId: targetDismissId }),
    });
    expect(userDismissRes.statusCode).toBe(204);

    const afterUserDismissFeedRes = await instance.inject({
      method: 'GET',
      url: '/user/recommendations/feed?limit=5',
      headers: { cookie: `${USER_SESSION_COOKIE}=${readerSessionToken}` },
    });
    expect(afterUserDismissFeedRes.statusCode).toBe(200);
    const afterUserDismissIds = afterUserDismissFeedRes
      .json<{ items: Array<{ work: { id: number } }> }>()
      .items.map((item) => item.work.id);
    expect(afterUserDismissIds).not.toContain(targetDismissId);

    const futureMetricsRunAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const metricsTriggerRes = await instance.inject({
      method: 'POST',
      url: '/admin/jobs/recommendation.metrics_refresh/trigger',
      headers: jsonHeaders,
      payload: JSON.stringify({ runAt: futureMetricsRunAt }),
    });
    expect(metricsTriggerRes.statusCode).toBe(200);
    expect(metricsTriggerRes.json()).toMatchObject({
      jobName: 'recommendation.metrics_refresh',
      status: 'completed',
    });

    const recMetricsRes = await instance.inject({
      method: 'GET',
      url: '/admin/recommendations/metrics?range=7d&scope=ALL',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(recMetricsRes.statusCode).toBe(200);
    const recMetricsBody = recMetricsRes.json<{
      range: string;
      scope: string;
      summary: { impressions: number; clicks: number };
    }>();
    expect(recMetricsBody.range).toBe('7d');
    expect(recMetricsBody.scope).toBe('ALL');
    expect(recMetricsBody.summary.impressions).toBeGreaterThanOrEqual(1);
    expect(recMetricsBody.summary.clicks).toBeGreaterThanOrEqual(1);
  });
});
