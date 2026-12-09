import { NodeAdapter } from '@nestjs/platform-node';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import bcrypt from 'bcrypt';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { sanitizeLogValue } from '#infra/observability/log-sanitizer.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import type { AuthAdmin } from '#infra/security/auth.decorators.ts';
import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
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
import { stagingPrefix } from '@moelian/upload-engine/core';

import { AppModule, configureApiApp } from '../../src/app.module.ts';
import { signTestAccessToken } from '../helpers/auth.ts';
import { createInMemoryFakeStorage } from '../helpers/fake-storage.ts';
import { createPgliteTestDb } from '../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../helpers/pglite-db.ts';

const TEST_JWT_SECRET = 'full-contract-e2e-jwt-secret-at-least-32-characters';
const TEST_REQUEST_UUID = '550e8400-e29b-41d4-a716-446655440001';
const REFRESH_COOKIE_PATTERN = /moelian_refresh=([^;]+)/;

const signToken = (admin: AuthAdmin): Promise<string> =>
  signTestAccessToken(admin, TEST_JWT_SECRET);

const extractRefreshCookie = (headers: {
  readonly 'set-cookie'?: string | number | ReadonlyArray<string>;
}): string | undefined => {
  const raw = headers['set-cookie'];
  const headerStr = Array.isArray(raw) ? raw.join('; ') : typeof raw === 'string' ? raw : '';
  return REFRESH_COOKIE_PATTERN.exec(headerStr)?.[1];
};

describe('Full AppModule E2E 契约与安全验收（12 域 63 端点，PGlite 真实库）', () => {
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
    readonly docsEnabled?: boolean;
    readonly storage?: ObjectStorageService;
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

  it('完整装配全部 12 个业务域与 63 端点 OpenAPI、Scalar 开关及健康探针', async () => {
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
    expect(operationCount).toBe(63);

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
    const loggedMeta = serverErrorCalls[0]?.[1] as { readonly error?: unknown };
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
      works: Array<{ id: number; contentType: string; updatedAt: string }>;
      tags: Array<{ id: number; updatedAt: string }>;
    }>();
    expect(sitemapBody.works).toMatchObject([{ id: work.id, contentType: ContentType.Manga }]);
    expect(sitemapBody.tags.map((item) => item.id)).toContain(tagDaily.id);

    const publicDetailRes = await instance.inject({
      method: 'GET',
      url: `/public/works/${work.id}`,
    });
    expect(publicDetailRes.statusCode).toBe(200);
    expect(publicDetailRes.json()).toMatchObject({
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

    const emptyStagingRes = await instance.inject({
      method: 'POST',
      url: '/admin/staging-units',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      payload: '',
    });
    expect(emptyStagingRes.statusCode).toBe(400);
    expect(emptyStagingRes.json()).toMatchObject({ code: 'BAD_REQUEST' });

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

  it('覆盖 resources.verify、stagingUnits 全链路、chapters.updateNovelIndex 与 2MB 流式 413 拒收', async () => {
    const encoder = new TextEncoder();
    const { storage, objects } = createInMemoryFakeStorage();

    const admin = await testDb.db.admin.create({
      data: {
        username: 'staging_e2e_admin',
        nickname: '收稿站务',
        password: 'hash',
        status: AccountStatus.Active,
      },
    });
    const mangaWork = await testDb.db.work.create({
      data: {
        title: 'E2E 漫画作品',
        content_type: ContentType.Manga,
        author: '作者',
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Draft,
      },
    });
    const novelWork = await testDb.db.work.create({
      data: {
        title: 'E2E 小说作品',
        content_type: ContentType.Novel,
        author: '作者',
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Draft,
      },
    });

    const { app: instance } = await bootFullApp({ storage });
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

    // 2. 漫画 StagingUnit 完整 HTTP 链路
    const mangaCreateRes = await instance.inject({
      method: 'POST',
      url: '/admin/staging-units',
      headers: jsonHeaders,
      payload: JSON.stringify({
        requestId: 'e2e-manga-unit-1',
        contentType: ContentType.Manga,
        title: '第一话',
        sortHint: 1,
        files: [
          {
            fileId: 'p1',
            storageName: 'raw_1.webp',
            originalName: '01.jpg',
            size: 120,
            kept: true,
          },
          {
            fileId: 'p2',
            storageName: 'raw_2.webp',
            originalName: '999_tail.jpg',
            size: 60,
            kept: true,
            flaggedReason: 'suspicious_tail_name',
          },
        ],
      }),
    });
    expect(mangaCreateRes.statusCode).toBe(201);
    const mangaUnit = mangaCreateRes.json<{ id: string; version: number }>();
    const mangaPrefix = stagingPrefix(mangaUnit.id);
    objects.set(`${mangaPrefix}raw_1.webp`, new Uint8Array(120));
    objects.set(`${mangaPrefix}raw_2.webp`, new Uint8Array(60));

    const sealRes = await instance.inject({
      method: 'POST',
      url: `/admin/staging-units/${mangaUnit.id}/seal`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(sealRes.statusCode).toBe(200);
    const sealed = sealRes.json<{ version: number; status: string; pageCount: number }>();
    expect(sealed).toMatchObject({ status: 'Ready', pageCount: 2 });

    const listRes = await instance.inject({
      method: 'GET',
      url: '/admin/staging-units?status=Ready&unboundOnly=true&page=1&limit=20',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(listRes.statusCode).toBe(200);
    const listBody = listRes.json<{
      items: Array<{ id: string; flaggedCount: number; previewUrl: string | null }>;
      total: number;
    }>();
    expect(listBody.total).toBe(1);
    expect(listBody.items[0]).toMatchObject({ id: mangaUnit.id, flaggedCount: 1 });
    expect(listBody.items[0]?.previewUrl).toContain('raw_1.webp');

    const getRes = await instance.inject({
      method: 'GET',
      url: `/admin/staging-units/${mangaUnit.id}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(getRes.statusCode).toBe(200);

    const patchRes = await instance.inject({
      method: 'PATCH',
      url: `/admin/staging-units/${mangaUnit.id}`,
      headers: jsonHeaders,
      payload: JSON.stringify({
        version: sealed.version,
        workId: mangaWork.id,
        files: [
          { fileId: 'p1', kept: true },
          { fileId: 'p2', kept: false },
        ],
      }),
    });
    expect(patchRes.statusCode).toBe(200);
    const patched = patchRes.json<{ version: number; pageCount: number }>();
    expect(patched.pageCount).toBe(1);

    const stalePatchRes = await instance.inject({
      method: 'PATCH',
      url: `/admin/staging-units/${mangaUnit.id}`,
      headers: jsonHeaders,
      payload: JSON.stringify({ version: sealed.version, title: '过期版本' }),
    });
    expect(stalePatchRes.statusCode).toBe(409);
    expect(stalePatchRes.json()).toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });

    const presignAppendRes = await instance.inject({
      method: 'POST',
      url: `/admin/staging-units/${mangaUnit.id}/files/presign`,
      headers: jsonHeaders,
      payload: JSON.stringify({
        version: patched.version,
        files: [{ ext: 'webp', size: 96 }],
      }),
    });
    expect(presignAppendRes.statusCode).toBe(200);
    const presignedAppend = presignAppendRes.json<{
      version: number;
      files: Array<{ fileId: string; storageName: string; size: number; url: string | null }>;
    }>();
    const appendSlot = presignedAppend.files[0];
    expect(appendSlot?.url).not.toBeNull();
    if (appendSlot !== undefined) {
      objects.set(`${mangaPrefix}${appendSlot.storageName}`, new Uint8Array(96));
    }

    const commitAppendRes = await instance.inject({
      method: 'POST',
      url: `/admin/staging-units/${mangaUnit.id}/files/commit`,
      headers: jsonHeaders,
      payload: JSON.stringify({
        version: patched.version,
        files: [
          {
            fileId: appendSlot?.fileId ?? '',
            storageName: appendSlot?.storageName ?? '',
            originalName: '003-fix.webp',
            size: 96,
            kept: true,
          },
        ],
      }),
    });
    expect(commitAppendRes.statusCode).toBe(200);
    const committedAppend = commitAppendRes.json<{ version: number; pageCount: number }>();
    expect(committedAppend.pageCount).toBe(2);

    const promoteRes = await instance.inject({
      method: 'POST',
      url: `/admin/staging-units/${mangaUnit.id}/promote`,
      headers: jsonHeaders,
      payload: JSON.stringify({
        version: committedAppend.version,
        workId: mangaWork.id,
        autoPublish: true,
        publishWork: true,
      }),
    });
    expect(promoteRes.statusCode).toBe(200);
    const promoted = promoteRes.json<{
      chapterId: number;
      chapterStatus: string;
      workStatus: string;
    }>();
    expect(promoted).toMatchObject({
      chapterStatus: PublishStatus.Published,
      workStatus: PublishStatus.Published,
    });
    const promotedChapter = await testDb.db.chapter.findUnique({
      where: { id: promoted.chapterId },
      include: { product: true },
    });
    expect(objects.has(`${promotedChapter?.product?.key ?? ''}000001.webp`)).toBe(true);
    expect(objects.has(`${promotedChapter?.product?.key ?? ''}000002.webp`)).toBe(true);
    expect(objects.has(`${promotedChapter?.product?.key ?? ''}000003.webp`)).toBe(false);

    // 3. 小说暂存改字 -> 转正 -> 预览透出 imageKey -> 已入库写时复制改字
    const initNovelBytes = encoder.encode(
      JSON.stringify([
        { type: 'text', content: '初稿正文' },
        { type: 'img', url: 'placeholder_1' },
      ]),
    );
    const novelCreateRes = await instance.inject({
      method: 'POST',
      url: '/admin/staging-units',
      headers: jsonHeaders,
      payload: JSON.stringify({
        requestId: 'e2e-novel-unit-1',
        contentType: ContentType.Novel,
        title: '小说第一章',
        files: [
          {
            fileId: 'idx',
            storageName: 'index.json',
            originalName: 'index.json',
            size: initNovelBytes.byteLength,
            kept: true,
          },
          {
            fileId: 'img1',
            storageName: 'placeholder_1.webp',
            originalName: '1.webp',
            size: 180,
            kept: true,
          },
        ],
      }),
    });
    expect(novelCreateRes.statusCode).toBe(201);
    const novelUnit = novelCreateRes.json<{ id: string }>();
    const novelPrefix = stagingPrefix(novelUnit.id);
    objects.set(`${novelPrefix}index.json`, initNovelBytes);
    objects.set(`${novelPrefix}placeholder_1.webp`, new Uint8Array(180));

    const novelSealRes = await instance.inject({
      method: 'POST',
      url: `/admin/staging-units/${novelUnit.id}/seal`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(novelSealRes.statusCode).toBe(200);
    const novelSealed = novelSealRes.json<{ version: number }>();

    const stagingEditRes = await instance.inject({
      method: 'PUT',
      url: `/admin/staging-units/${novelUnit.id}/novel-index`,
      headers: jsonHeaders,
      payload: JSON.stringify({
        version: novelSealed.version,
        blocks: [
          { type: 'text', content: '暂存修订正文' },
          { type: 'img', url: 'placeholder_1' },
        ],
      }),
    });
    expect(stagingEditRes.statusCode).toBe(200);
    const stagingEdited = stagingEditRes.json<{ version: number; wordCount: number }>();
    expect(stagingEdited.wordCount).toBe(6);

    const novelPromoteRes = await instance.inject({
      method: 'POST',
      url: `/admin/staging-units/${novelUnit.id}/promote`,
      headers: jsonHeaders,
      payload: JSON.stringify({
        version: stagingEdited.version,
        workId: novelWork.id,
        autoPublish: false,
        publishWork: false,
      }),
    });
    expect(novelPromoteRes.statusCode).toBe(200);
    const novelPromoted = novelPromoteRes.json<{ chapterId: number }>();
    const oldChapterBeforeEdit = await testDb.db.chapter.findUnique({
      where: { id: novelPromoted.chapterId },
      select: { product_id: true },
    });

    const previewRes = await instance.inject({
      method: 'GET',
      url: `/admin/chapters/${novelPromoted.chapterId}/preview`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(previewRes.statusCode).toBe(200);
    expect(previewRes.json()).toMatchObject({
      contentType: ContentType.Novel,
      blocks: [
        { type: 'text', content: '暂存修订正文' },
        {
          type: 'img',
          imageKey: 'placeholder_1',
        },
      ],
    });

    const chapterEditRes = await instance.inject({
      method: 'PUT',
      url: `/admin/chapters/${novelPromoted.chapterId}/novel-index`,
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
    expect(chapterEdited.productId).not.toBe(oldChapterBeforeEdit?.product_id);
    const oldProdAfter = await testDb.db.resource.findUnique({
      where: { id: oldChapterBeforeEdit?.product_id ?? 0 },
    });
    expect(oldProdAfter?.status).toBe(ResourceStatus.Pending);

    // 4. batchPromote 与 discard
    const batchUnitRes = await instance.inject({
      method: 'POST',
      url: '/admin/staging-units',
      headers: jsonHeaders,
      payload: JSON.stringify({
        requestId: 'e2e-batch-unit-1',
        contentType: ContentType.Novel,
        title: '小说第二章',
        files: [
          {
            fileId: 'idx',
            storageName: 'index.json',
            originalName: 'index.json',
            size: encoder.encode('[{"type":"text","content":"第二章"}]').byteLength,
            kept: true,
          },
        ],
      }),
    });
    expect(batchUnitRes.statusCode).toBe(201);
    const batchUnit = batchUnitRes.json<{ id: string }>();
    objects.set(
      `${stagingPrefix(batchUnit.id)}index.json`,
      encoder.encode('[{"type":"text","content":"第二章"}]'),
    );
    const batchSeal = await instance.inject({
      method: 'POST',
      url: `/admin/staging-units/${batchUnit.id}/seal`,
      headers: { authorization: `Bearer ${token}` },
    });
    const batchSealed = batchSeal.json<{ version: number }>();

    const batchPromoteRes = await instance.inject({
      method: 'POST',
      url: '/admin/staging-units/batch-promote',
      headers: jsonHeaders,
      payload: JSON.stringify({
        workId: novelWork.id,
        units: [{ id: batchUnit.id, version: batchSealed.version }],
        autoPublish: true,
        publishWork: true,
      }),
    });
    expect(batchPromoteRes.statusCode).toBe(200);
    const batchPromoted = batchPromoteRes.json<{
      workId: number;
      workStatus: string;
      promoted: Array<{ chapterId: number }>;
    }>();
    expect(batchPromoted).toMatchObject({
      workId: novelWork.id,
      workStatus: PublishStatus.Published,
    });

    const publicNovelChapterId = batchPromoted.promoted[0]?.chapterId;
    expect(publicNovelChapterId).toBeDefined();
    const publicNovelContentRes = await instance.inject({
      method: 'GET',
      url: `/public/chapters/${publicNovelChapterId}/content`,
    });
    expect(publicNovelContentRes.statusCode).toBe(200);
    expect(publicNovelContentRes.json()).toMatchObject({
      chapterId: publicNovelChapterId,
      contentType: ContentType.Novel,
      novel: {
        blocks: [{ type: 'text', content: '第二章' }],
      },
    });

    const discardTargetRes = await instance.inject({
      method: 'POST',
      url: '/admin/staging-units',
      headers: jsonHeaders,
      payload: JSON.stringify({
        requestId: 'e2e-discard-unit',
        contentType: ContentType.Manga,
        title: '待放弃单元',
        files: [
          {
            fileId: 'p1',
            storageName: '000001.webp',
            originalName: '01.jpg',
            size: 100,
            kept: true,
          },
        ],
      }),
    });
    expect(discardTargetRes.statusCode).toBe(201);
    const discardId = discardTargetRes.json<{ id: string }>().id;
    const discardRes = await instance.inject({
      method: 'DELETE',
      url: `/admin/staging-units/${discardId}`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(discardRes.statusCode).toBe(200);
    expect(discardRes.json()).toEqual({ id: discardId, discarded: true });

    // 5. POST /admin/staging-units 超 2MB 载荷流式 413 拦截
    const oversizedRes = await instance.inject({
      method: 'POST',
      url: '/admin/staging-units',
      headers: {
        ...jsonHeaders,
        'content-length': String(2 * 1024 * 1024 + 1),
      },
      payload: '{}',
    });
    expect(oversizedRes.statusCode).toBe(413);
    expect(oversizedRes.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });
  });
});
