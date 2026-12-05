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

describe('Full AppModule E2E 契约与安全验收（11 域 52 端点，PGlite 真实库）', () => {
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
    vi.stubEnv('CRON_ENABLED', 'false');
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

  it('完整装配全部 11 个业务域与 52 端点 OpenAPI、Scalar 开关及健康探针', async () => {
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
    expect(operationCount).toBe(52);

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
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ content: '第 4 条触发限流的反馈内容' }),
    });
    expect(throttledRes.statusCode).toBe(429);
    expect(throttledRes.json()).toMatchObject({ code: 'TOO_MANY_REQUESTS' });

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

    // 公开端终态契约校验（作品列表、详情、推荐、标签）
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
          lastChapterSortOrder: 2,
        },
      ],
    });

    const publicDetailRes = await instance.inject({
      method: 'GET',
      url: `/public/works/${work.id}`,
    });
    expect(publicDetailRes.statusCode).toBe(200);
    expect(publicDetailRes.json()).toMatchObject({
      id: work.id,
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

    const publicRecommendRes = await instance.inject({
      method: 'GET',
      url: `/public/works/${work.id}/recommendations?limit=5`,
    });
    expect(publicRecommendRes.statusCode).toBe(200);
    expect(publicRecommendRes.json()).toEqual({ items: [], total: 0 });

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

    const emptyBatchRes = await instance.inject({
      method: 'POST',
      url: '/admin/upload-batches',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      payload: '',
    });
    expect(emptyBatchRes.statusCode).toBe(400);
    expect(emptyBatchRes.json()).toMatchObject({ code: 'BAD_REQUEST' });

    expect(errorSpy).not.toHaveBeenCalled();
  });
});
