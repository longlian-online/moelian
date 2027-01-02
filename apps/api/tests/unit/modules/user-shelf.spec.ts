import type { NestNodeApplication } from '@nestjs/platform-node';
import { NodeAdapter } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AppConfigModule } from '#infra/config/app-config.module.ts';
import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DbModule } from '#infra/db/db.module.ts';
import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { ErrorsModule } from '#infra/errors/errors.module.ts';
import { ObservabilityModule } from '#infra/observability/observability.module.ts';
import { AppOrpcModule } from '#infra/orpc/orpc.module.ts';
import { SecurityModule } from '#infra/security/security.module.ts';
import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { StorageModule } from '#infra/storage/storage.module.ts';
import { ResourcesModule } from '#modules/resources/resources.module.ts';
import { SessionsModule } from '#modules/sessions/sessions.module.ts';
import { UserSessionsService } from '#modules/sessions/user-sessions.service.ts';
import { UserShelfModule } from '#modules/user-shelf/user-shelf.module.ts';
import {
  AccountStatus,
  ContentType,
  LengthType,
  PublishStatus,
  ResourceStatus,
  ResourceType,
  SerialStatus,
} from '@moelian/contracts/common';
import { USER_SESSION_COOKIE } from '@moelian/contracts/user';

import { configureApiApp } from '../../../src/app.module.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';

const TEST_JWT_SECRET = 'user-shelf-e2e-jwt-secret-must-be-at-least-32-chars';
const MAIN_ORIGIN = 'http://localhost:3000';
const ADMIN_ORIGIN = 'http://localhost:5173';

describe('UserShelfController HTTP E2E（书架与阅读历史 8 端点）', () => {
  let testDb: PgliteTestDb;
  let app: NestNodeApplication;
  let userSessions: UserSessionsService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();

    const moduleRef = await Test.createTestingModule({
      imports: [
        AppConfigModule.forRoot({
          env: {
            NODE_ENV: 'test',
            DATABASE_URL: 'postgresql://moelian:moelian@127.0.0.1:5432/moelian_api_test',
            JWT_SECRET: TEST_JWT_SECRET,
            MAIN_ALLOWED_ORIGINS: MAIN_ORIGIN,
            ADMIN_ALLOWED_ORIGINS: ADMIN_ORIGIN,
            MAIL_DRIVER: 'disabled',
          },
        }),
        ObservabilityModule,
        ErrorsModule,
        DbModule,
        StorageModule,
        AppOrpcModule,
        SecurityModule,
        ResourcesModule,
        SessionsModule,
        UserShelfModule,
      ],
    })
      .overrideProvider(DB_CLIENT)
      .useValue(testDb.db)
      .overrideProvider(ObjectStorageService)
      .useValue({
        getPublicReadUrl: (key: string) => `https://cdn.example.test/${key}`,
      })
      .compile();

    app = moduleRef.createNestApplication<NestNodeApplication>(new NodeAdapter(), {
      bodyParser: false,
    });
    configureApiApp(app, app.get(AppConfigService));
    await app.init();
    userSessions = moduleRef.get(UserSessionsService);
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await app.close();
    await testDb.close();
  });

  const createAuthedUser = async (suffix: string) => {
    const user = await testDb.db.orm.public.User.create({
      nickname: `读者${suffix}`,
      email: `reader_${suffix}@example.com`,
      password_hash: 'scrypt-placeholder',
      status: AccountStatus.Active,
    });
    const session = await userSessions.createSession({
      userId: user.id,
      user_agent: 'vitest',
      ip_address: '127.0.0.1',
    });
    return {
      user,
      cookie: `${USER_SESSION_COOKIE}=${session.rawToken}`,
    };
  };

  const seedWork = async (options: {
    title: string;
    contentType: ContentType;
    status?: PublishStatus;
    author?: string;
    serialStatus?: SerialStatus;
    lastChapterPublishedAt?: Date | null;
    coverKey?: string;
    chapters?: Array<{
      title: string;
      sortOrder: number;
      status?: PublishStatus;
      pageCount?: number | null;
      wordCount?: number | null;
    }>;
  }) => {
    let coverId: number | undefined;
    if (options.coverKey) {
      const cover = await testDb.db.orm.public.Resource.create({
        type: ResourceType.Cover,
        key: options.coverKey,
        size: BigInt(1024),
        status: ResourceStatus.Active,
      });
      coverId = cover.id;
    }

    const work = await testDb.db.orm.public.Work.create({
      title: options.title,
      author: options.author ?? '测试作者',
      content_type: options.contentType,
      length_type: LengthType.Medium,
      serial_status: options.serialStatus ?? SerialStatus.Serializing,
      status: options.status ?? PublishStatus.Published,
      cover_id: coverId,
      published_at:
        (options.status ?? PublishStatus.Published) === PublishStatus.Published
          ? new Date('2026-12-01T00:00:00.000Z')
          : null,
      last_chapter_published_at:
        options.lastChapterPublishedAt !== undefined
          ? options.lastChapterPublishedAt
          : (options.status ?? PublishStatus.Published) === PublishStatus.Published
            ? new Date('2026-12-10T00:00:00.000Z')
            : null,
    });

    const chapters = [];
    for (const [idx, ch] of (options.chapters ?? []).entries()) {
      const chStatus = ch.status ?? PublishStatus.Published;
      const product =
        chStatus === PublishStatus.Published
          ? await testDb.db.orm.public.Resource.create({
              type:
                options.contentType === ContentType.Manga
                  ? ResourceType.ExtractManga
                  : ResourceType.ExtractNovel,
              key: `product/${work.id}/${idx}-${ch.sortOrder}`,
              size: BigInt(2048),
              status: ResourceStatus.Active,
            })
          : null;

      const created = await testDb.db.orm.public.Chapter.create({
        work_id: work.id,
        title: ch.title,
        sort_order: ch.sortOrder,
        status: chStatus,
        product_id: product?.id,
        page_count: ch.pageCount ?? (options.contentType === ContentType.Manga ? 20 : null),
        word_count: ch.wordCount ?? (options.contentType === ContentType.Novel ? 3000 : null),
        published_at:
          chStatus === PublishStatus.Published ? new Date('2026-12-10T00:00:00.000Z') : null,
      });
      chapters.push(created);
    }

    return { work, chapters };
  };

  it('未登录访问返回 401，非法 Origin 写操作返回 403', async () => {
    const { cookie } = await createAuthedUser('auth');
    const { work } = await seedWork({
      title: '权限校验漫画',
      contentType: ContentType.Manga,
      chapters: [{ title: '第 1 话', sortOrder: 10 }],
    });

    const unauthShelf = await app.inject({ method: 'GET', url: '/user/shelf' });
    expect(unauthShelf.statusCode).toBe(401);

    const unauthHistory = await app.inject({ method: 'GET', url: '/user/history' });
    expect(unauthHistory.statusCode).toBe(401);

    const unauthState = await app.inject({
      method: 'GET',
      url: `/user/works/${work.id}/state`,
    });
    expect(unauthState.statusCode).toBe(401);

    const wrongOriginAdd = await app.inject({
      method: 'PUT',
      url: `/user/shelf/${work.id}`,
      headers: {
        cookie,
        origin: ADMIN_ORIGIN,
      },
    });
    expect(wrongOriginAdd.statusCode).toBe(403);
  });

  it('书架加入/幂等/排序/筛选/单删/批量移出完整闭环，且移出书架保留阅读历史', async () => {
    const { cookie } = await createAuthedUser('shelf');
    const { work: manga1, chapters: manga1Chapters } = await seedWork({
      title: '百合漫画一',
      contentType: ContentType.Manga,
      coverKey: 'covers/manga1.webp',
      chapters: [
        { title: '第一话', sortOrder: 10, pageCount: 24 },
        { title: '第二话', sortOrder: 30, pageCount: 18 },
      ],
    });
    const { work: novel1, chapters: novel1Chapters } = await seedWork({
      title: '百合小说一',
      contentType: ContentType.Novel,
      chapters: [{ title: '第一章', sortOrder: 5 }],
    });
    const { work: draftWork } = await seedWork({
      title: '草稿作品',
      contentType: ContentType.Manga,
      status: PublishStatus.Draft,
    });

    // 草稿作品不可加入书架
    const addDraft = await app.inject({
      method: 'PUT',
      url: `/user/shelf/${draftWork.id}`,
      headers: { cookie, origin: MAIN_ORIGIN },
    });
    expect(addDraft.statusCode).toBe(404);

    // 依次加入两部作品，验证重复加入保持原 savedAt 幂等
    const add1 = await app.inject({
      method: 'PUT',
      url: `/user/shelf/${manga1.id}`,
      headers: { cookie, origin: MAIN_ORIGIN },
    });
    expect(add1.statusCode).toBe(200);
    const add1Body = add1.json<{ workId: number; savedAt: string }>();
    expect(add1Body.workId).toBe(manga1.id);

    const add1Again = await app.inject({
      method: 'PUT',
      url: `/user/shelf/${manga1.id}`,
      headers: { cookie, origin: MAIN_ORIGIN },
    });
    expect(add1Again.statusCode).toBe(200);
    expect(add1Again.json<{ savedAt: string }>().savedAt).toBe(add1Body.savedAt);

    await new Promise((resolve) => setTimeout(resolve, 15));
    const add2 = await app.inject({
      method: 'PUT',
      url: `/user/shelf/${novel1.id}`,
      headers: { cookie, origin: MAIN_ORIGIN },
    });
    expect(add2.statusCode).toBe(200);

    // 给 manga1 写一条阅读历史（读到第二话，sort_order=30 但动态目录序号应为 2）
    const mangaCh2 = manga1Chapters[1];
    expect(mangaCh2).toBeDefined();
    const upsertRes = await app.inject({
      method: 'PUT',
      url: `/user/history/${manga1.id}`,
      headers: { cookie, origin: MAIN_ORIGIN, 'content-type': 'application/json' },
      payload: {
        chapterId: mangaCh2?.id,
        position: { kind: 'manga', pageIndex: 99, totalPages: 99 },
      },
    });
    expect(upsertRes.statusCode).toBe(200);
    expect(upsertRes.json()).toMatchObject({
      chapterId: mangaCh2?.id,
      chapterTitle: '第二话',
      chapterIndex: 2,
      chapterAvailable: true,
      position: { kind: 'manga', pageIndex: 17, totalPages: 18 },
    });

    // 默认 SAVED_AT 排序：后加入的 novel1 在前，且未读 readingProgress=null
    const listSavedAt = await app.inject({
      method: 'GET',
      url: '/user/shelf',
      headers: { cookie },
    });
    expect(listSavedAt.statusCode).toBe(200);
    const savedAtData = listSavedAt.json<{
      items: Array<{
        work: { id: number; coverUrl: string | null; publishedChapterCount: number };
        readingProgress: { chapterIndex: number | null } | null;
      }>;
      total: number;
    }>();
    expect(savedAtData.total).toBe(2);
    expect(savedAtData.items.map((item) => item.work.id)).toEqual([novel1.id, manga1.id]);
    expect(savedAtData.items[0]?.readingProgress).toBeNull();
    expect(savedAtData.items[1]?.work.coverUrl).toBe('https://cdn.example.test/covers/manga1.webp');
    expect(savedAtData.items[1]?.work.publishedChapterCount).toBe(2);
    expect(savedAtData.items[1]?.readingProgress?.chapterIndex).toBe(2);

    // LAST_READ 排序：读过的 manga1 排前，未读 novel1 排后
    const listLastRead = await app.inject({
      method: 'GET',
      url: '/user/shelf?sort=LAST_READ',
      headers: { cookie },
    });
    expect(listLastRead.statusCode).toBe(200);
    expect(
      listLastRead.json<{ items: Array<{ work: { id: number } }> }>().items.map((i) => i.work.id),
    ).toEqual([manga1.id, novel1.id]);

    const listNovel = await app.inject({
      method: 'GET',
      url: '/user/shelf?contentType=Novel',
      headers: { cookie },
    });
    expect(listNovel.statusCode).toBe(200);
    expect(listNovel.json<{ total: number }>().total).toBe(1);

    const stateRes = await app.inject({
      method: 'GET',
      url: `/user/works/${manga1.id}/state`,
      headers: { cookie },
    });
    expect(stateRes.statusCode).toBe(200);
    expect(stateRes.json()).toMatchObject({
      workId: manga1.id,
      inShelf: true,
      readingProgress: {
        chapterId: mangaCh2?.id,
        chapterIndex: 2,
        chapterAvailable: true,
      },
    });

    // 给 novel1 也写一条进度，然后批量移出书架并验证阅读历史完整保留
    const novelCh1 = novel1Chapters[0];
    const upsertNovel = await app.inject({
      method: 'PUT',
      url: `/user/history/${novel1.id}`,
      headers: { cookie, origin: MAIN_ORIGIN, 'content-type': 'application/json' },
      payload: {
        chapterId: novelCh1?.id,
        position: { kind: 'novel', percentage: 0.62, anchorIndex: 12, offsetRatio: 0.4 },
      },
    });
    expect(upsertNovel.statusCode).toBe(200);

    const removeOne = await app.inject({
      method: 'DELETE',
      url: `/user/shelf/${manga1.id}`,
      headers: { cookie, origin: MAIN_ORIGIN },
    });
    expect(removeOne.statusCode).toBe(204);

    const batchRemove = await app.inject({
      method: 'POST',
      url: '/user/shelf/batch-remove',
      headers: { cookie, origin: MAIN_ORIGIN, 'content-type': 'application/json' },
      payload: { workIds: [manga1.id, novel1.id, novel1.id] },
    });
    expect(batchRemove.statusCode).toBe(200);
    expect(batchRemove.json()).toEqual({ removedCount: 1 });

    const historyAfterShelfRemove = await app.inject({
      method: 'GET',
      url: '/user/history',
      headers: { cookie },
    });
    expect(historyAfterShelfRemove.statusCode).toBe(200);
    expect(historyAfterShelfRemove.json<{ total: number }>().total).toBe(2);
  });

  it('阅读进度校验、服务端时间写入、章节下架降级与批量删除历史保留书架', async () => {
    const { cookie } = await createAuthedUser('history');
    const { work: novel, chapters } = await seedWork({
      title: '长篇百合小说',
      contentType: ContentType.Novel,
      chapters: [
        { title: '序章', sortOrder: 10 },
        { title: '第一章', sortOrder: 20 },
      ],
    });
    const { work: manga } = await seedWork({
      title: '短篇漫画',
      contentType: ContentType.Manga,
      chapters: [{ title: '全一话', sortOrder: 1 }],
    });

    await app.inject({
      method: 'PUT',
      url: `/user/shelf/${novel.id}`,
      headers: { cookie, origin: MAIN_ORIGIN },
    });

    const ch1 = chapters[0];
    const ch2 = chapters[1];
    expect(ch1 && ch2).toBeTruthy();

    // 类型不匹配返回 400，超过 Int32 上限也返回 400
    const mismatch = await app.inject({
      method: 'PUT',
      url: `/user/history/${novel.id}`,
      headers: { cookie, origin: MAIN_ORIGIN, 'content-type': 'application/json' },
      payload: {
        chapterId: ch1?.id,
        position: { kind: 'manga', pageIndex: 1, totalPages: 10 },
      },
    });
    expect(mismatch.statusCode).toBe(400);

    const overflowAnchor = await app.inject({
      method: 'PUT',
      url: `/user/history/${novel.id}`,
      headers: { cookie, origin: MAIN_ORIGIN, 'content-type': 'application/json' },
      payload: {
        chapterId: ch1?.id,
        position: { kind: 'novel', percentage: 0.5, anchorIndex: 2_147_483_648, offsetRatio: 0.1 },
      },
    });
    expect(overflowAnchor.statusCode).toBe(400);

    // 跨作品章节返回 404
    const crossWork = await app.inject({
      method: 'PUT',
      url: `/user/history/${manga.id}`,
      headers: { cookie, origin: MAIN_ORIGIN, 'content-type': 'application/json' },
      payload: {
        chapterId: ch1?.id,
        position: { kind: 'manga', pageIndex: 1, totalPages: 10 },
      },
    });
    expect(crossWork.statusCode).toBe(404);

    // 写入阅读进度并验证使用服务端当前时间
    const beforeWriteMs = Date.now();
    const writeFirst = await app.inject({
      method: 'PUT',
      url: `/user/history/${novel.id}`,
      headers: { cookie, origin: MAIN_ORIGIN, 'content-type': 'application/json' },
      payload: {
        chapterId: ch2?.id,
        position: { kind: 'novel', percentage: 0.8, anchorIndex: 20, offsetRatio: 0.2 },
      },
    });
    const afterWriteMs = Date.now();
    expect(writeFirst.statusCode).toBe(200);
    expect(writeFirst.json()).toMatchObject({ chapterId: ch2?.id, chapterIndex: 2 });
    const firstReadMs = Date.parse(writeFirst.json<{ lastReadAt: string }>().lastReadAt);
    expect(firstReadMs).toBeGreaterThanOrEqual(beforeWriteMs - 1000);
    expect(firstReadMs).toBeLessThanOrEqual(afterWriteMs + 1000);

    // 若已读章节退回 Draft，历史列表仍保留作品但标记 chapterAvailable=false
    if (!ch2) {
      throw new Error('missing chapter');
    }
    await testDb.db.orm.public.Chapter.where({ id: ch2.id }).updateFirst({
      status: PublishStatus.Draft,
    });
    const listDegraded = await app.inject({
      method: 'GET',
      url: '/user/history',
      headers: { cookie },
    });
    expect(listDegraded.statusCode).toBe(200);
    expect(
      listDegraded.json<{
        items: Array<{
          readingProgress: {
            chapterId: number | null;
            chapterAvailable: boolean;
            chapterIndex: number | null;
          };
        }>;
      }>().items[0],
    ).toMatchObject({
      readingProgress: {
        chapterId: null,
        chapterAvailable: false,
        chapterIndex: null,
      },
    });

    // 切回可用章节时直接覆写进度并刷新服务端 lastReadAt
    const writeBack = await app.inject({
      method: 'PUT',
      url: `/user/history/${novel.id}`,
      headers: { cookie, origin: MAIN_ORIGIN, 'content-type': 'application/json' },
      payload: {
        chapterId: ch1?.id,
        position: { kind: 'novel', percentage: 0.5, anchorIndex: 10, offsetRatio: 0.3 },
      },
    });
    expect(writeBack.statusCode).toBe(200);
    expect(writeBack.json()).toMatchObject({
      chapterId: ch1?.id,
      chapterIndex: 1,
      chapterAvailable: true,
    });

    // 批量删除历史后，书架中的作品依然保留
    const batchRemoveRes = await app.inject({
      method: 'POST',
      url: '/user/history/batch-remove',
      headers: { cookie, origin: MAIN_ORIGIN, 'content-type': 'application/json' },
      payload: { workIds: [novel.id, novel.id] },
    });
    expect(batchRemoveRes.statusCode).toBe(200);
    expect(batchRemoveRes.json()).toEqual({ removedCount: 1 });

    const historyAfterRemove = await app.inject({
      method: 'GET',
      url: '/user/history',
      headers: { cookie },
    });
    expect(historyAfterRemove.json<{ total: number }>().total).toBe(0);

    const shelfAfterRemove = await app.inject({
      method: 'GET',
      url: '/user/shelf',
      headers: { cookie },
    });
    expect(shelfAfterRemove.json<{ total: number }>().total).toBe(1);
  });

  it('严格隔离不同用户的书架、阅读历史与单作品状态', async () => {
    const userA = await createAuthedUser('isolate_a');
    const userB = await createAuthedUser('isolate_b');

    const { work: manga, chapters: mangaChapters } = await seedWork({
      title: '隔离测试漫画',
      contentType: ContentType.Manga,
      chapters: [
        { title: '第一话', sortOrder: 1, pageCount: 10 },
        { title: '第二话', sortOrder: 2, pageCount: 15 },
      ],
    });
    const mCh2 = mangaChapters[1];
    expect(mCh2).toBeTruthy();

    await app.inject({
      method: 'PUT',
      url: `/user/shelf/${manga.id}`,
      headers: { cookie: userA.cookie, origin: MAIN_ORIGIN },
    });
    await app.inject({
      method: 'PUT',
      url: `/user/history/${manga.id}`,
      headers: { cookie: userA.cookie, origin: MAIN_ORIGIN, 'content-type': 'application/json' },
      payload: {
        chapterId: mCh2?.id,
        position: { kind: 'manga', pageIndex: 10, totalPages: 15 },
      },
    });

    const mangaStateA = await app.inject({
      method: 'GET',
      url: `/user/works/${manga.id}/state`,
      headers: { cookie: userA.cookie },
    });
    expect(mangaStateA.json()).toMatchObject({
      inShelf: true,
      readingProgress: { chapterId: mCh2?.id, chapterIndex: 2 },
    });

    // 验证用户 B 完全看不到用户 A 的书架与历史
    const shelfB = await app.inject({
      method: 'GET',
      url: '/user/shelf',
      headers: { cookie: userB.cookie },
    });
    expect(shelfB.json()).toEqual({ items: [], total: 0 });
    const stateB = await app.inject({
      method: 'GET',
      url: `/user/works/${manga.id}/state`,
      headers: { cookie: userB.cookie },
    });
    expect(stateB.json()).toEqual({
      workId: manga.id,
      inShelf: false,
      savedAt: null,
      readingProgress: null,
    });
    const historyB = await app.inject({
      method: 'GET',
      url: '/user/history',
      headers: { cookie: userB.cookie },
    });
    expect(historyB.json()).toEqual({ items: [], total: 0 });
  });

  it('支持最近更新排序、追更红点与历史媒介筛选', async () => {
    const { cookie } = await createAuthedUser('filter');
    const nowMs = Date.now();
    const { work: updatedWork, chapters: updatedChapters } = await seedWork({
      title: '星光咖啡馆',
      author: '柚子盐',
      contentType: ContentType.Manga,
      serialStatus: SerialStatus.Serializing,
      lastChapterPublishedAt: new Date(nowMs + 60_000),
      chapters: [{ title: '第1话', sortOrder: 10, pageCount: 12 }],
    });
    const { work: caughtUpWork, chapters: caughtUpChapters } = await seedWork({
      title: '晴空下的书信',
      author: '林雾',
      contentType: ContentType.Novel,
      serialStatus: SerialStatus.Completed,
      lastChapterPublishedAt: new Date(nowMs - 60_000),
      chapters: [{ title: '第1章', sortOrder: 10 }],
    });
    const { work: unreadWork } = await seedWork({
      title: '冬日铁道纪行',
      author: '北川',
      contentType: ContentType.Manga,
      serialStatus: SerialStatus.Serializing,
      lastChapterPublishedAt: new Date(nowMs + 120_000),
      chapters: [{ title: '第1话', sortOrder: 10, pageCount: 16 }],
    });

    for (const work of [caughtUpWork, updatedWork, unreadWork]) {
      await app.inject({
        method: 'PUT',
        url: `/user/shelf/${work.id}`,
        headers: { cookie, origin: MAIN_ORIGIN },
      });
    }

    // updatedWork 的最新章节发布时间晚于当前阅读时间 -> hasNewChapter = true
    await app.inject({
      method: 'PUT',
      url: `/user/history/${updatedWork.id}`,
      headers: { cookie, origin: MAIN_ORIGIN, 'content-type': 'application/json' },
      payload: {
        chapterId: updatedChapters[0]?.id,
        position: { kind: 'manga', pageIndex: 4, totalPages: 12 },
      },
    });
    // caughtUpWork 在更新之后读过 -> hasNewChapter = false
    await app.inject({
      method: 'PUT',
      url: `/user/history/${caughtUpWork.id}`,
      headers: { cookie, origin: MAIN_ORIGIN, 'content-type': 'application/json' },
      payload: {
        chapterId: caughtUpChapters[0]?.id,
        position: { kind: 'novel', percentage: 0.8, anchorIndex: 8, offsetRatio: 0.2 },
      },
    });

    // sort=UPDATED 按 last_chapter_published_at DESC 排序：unreadWork -> updatedWork -> caughtUpWork
    const sortedByUpdated = await app.inject({
      method: 'GET',
      url: '/user/shelf?sort=UPDATED',
      headers: { cookie },
    });
    expect(sortedByUpdated.statusCode).toBe(200);
    const updatedList = sortedByUpdated.json<{
      items: Array<{ work: { id: number }; hasNewChapter: boolean }>;
      total: number;
    }>();
    expect(updatedList.total).toBe(3);
    expect(updatedList.items.map((item) => item.work.id)).toEqual([
      unreadWork.id,
      updatedWork.id,
      caughtUpWork.id,
    ]);
    expect(updatedList.items.map((item) => item.hasNewChapter)).toEqual([false, true, false]);

    const novelHistory = await app.inject({
      method: 'GET',
      url: '/user/history?contentType=Novel',
      headers: { cookie },
    });
    expect(novelHistory.statusCode).toBe(200);
    expect(
      novelHistory.json<{ items: Array<{ work: { id: number } }> }>().items.map((i) => i.work.id),
    ).toEqual([caughtUpWork.id]);
  });

  it('并发首次加入书架与写入阅读历史均成功返回且不报错', async () => {
    const { cookie } = await createAuthedUser('concurrent');
    const { work, chapters } = await seedWork({
      title: '并发测试漫画',
      contentType: ContentType.Manga,
      chapters: [
        { title: '第一话', sortOrder: 10, pageCount: 10 },
        { title: '第二话', sortOrder: 20, pageCount: 15 },
      ],
    });
    const ch1 = chapters[0];
    const ch2 = chapters[1];
    expect(ch1 && ch2).toBeTruthy();

    const [shelfA, shelfB] = await Promise.all([
      app.inject({
        method: 'PUT',
        url: `/user/shelf/${work.id}`,
        headers: { cookie, origin: MAIN_ORIGIN },
      }),
      app.inject({
        method: 'PUT',
        url: `/user/shelf/${work.id}`,
        headers: { cookie, origin: MAIN_ORIGIN },
      }),
    ]);
    expect(shelfA.statusCode).toBe(200);
    expect(shelfB.statusCode).toBe(200);
    expect(shelfA.json<{ savedAt: string }>().savedAt).toBe(
      shelfB.json<{ savedAt: string }>().savedAt,
    );

    const [historyA, historyB] = await Promise.all([
      app.inject({
        method: 'PUT',
        url: `/user/history/${work.id}`,
        headers: { cookie, origin: MAIN_ORIGIN, 'content-type': 'application/json' },
        payload: {
          chapterId: ch1?.id,
          position: { kind: 'manga', pageIndex: 2, totalPages: 10 },
        },
      }),
      app.inject({
        method: 'PUT',
        url: `/user/history/${work.id}`,
        headers: { cookie, origin: MAIN_ORIGIN, 'content-type': 'application/json' },
        payload: {
          chapterId: ch2?.id,
          position: { kind: 'manga', pageIndex: 5, totalPages: 15 },
        },
      }),
    ]);
    expect(historyA.statusCode).toBe(200);
    expect(historyB.statusCode).toBe(200);

    const [putRace, delRace] = await Promise.all([
      app.inject({
        method: 'PUT',
        url: `/user/shelf/${work.id}`,
        headers: { cookie, origin: MAIN_ORIGIN },
      }),
      app.inject({
        method: 'DELETE',
        url: `/user/shelf/${work.id}`,
        headers: { cookie, origin: MAIN_ORIGIN },
      }),
    ]);
    expect(putRace.statusCode).toBe(200);
    expect(delRace.statusCode).toBe(204);
  });

  it('单次窗口查询同时正确返回未读、在读与章节下架降级作品的已发布章数与目录序号', async () => {
    const { cookie } = await createAuthedUser('single_scan');
    const { work: unreadWork } = await seedWork({
      title: '未读书架作品',
      contentType: ContentType.Manga,
      chapters: [
        { title: '第 1 话', sortOrder: 10 },
        { title: '第 2 话', sortOrder: 20 },
      ],
    });
    const { work: activeWork, chapters: activeChapters } = await seedWork({
      title: '在读书架作品',
      contentType: ContentType.Manga,
      chapters: [
        { title: '第 1 话', sortOrder: 10 },
        { title: '第 2 话', sortOrder: 30 },
        { title: '第 3 话', sortOrder: 50 },
      ],
    });
    const { work: degradedWork, chapters: degradedChapters } = await seedWork({
      title: '章节下架降级作品',
      contentType: ContentType.Novel,
      chapters: [
        { title: '第一章', sortOrder: 10 },
        { title: '第二章', sortOrder: 20 },
      ],
    });

    for (const work of [unreadWork, activeWork, degradedWork]) {
      await app.inject({
        method: 'PUT',
        url: `/user/shelf/${work.id}`,
        headers: { cookie, origin: MAIN_ORIGIN },
      });
    }

    await app.inject({
      method: 'PUT',
      url: `/user/history/${activeWork.id}`,
      headers: { cookie, origin: MAIN_ORIGIN, 'content-type': 'application/json' },
      payload: {
        chapterId: activeChapters[2]?.id,
        position: { kind: 'manga', pageIndex: 3, totalPages: 20 },
      },
    });
    await app.inject({
      method: 'PUT',
      url: `/user/history/${degradedWork.id}`,
      headers: { cookie, origin: MAIN_ORIGIN, 'content-type': 'application/json' },
      payload: {
        chapterId: degradedChapters[1]?.id,
        position: { kind: 'novel', percentage: 0.4, anchorIndex: 3, offsetRatio: 0.2 },
      },
    });
    const degradedCh2 = degradedChapters[1];
    if (!degradedCh2) {
      throw new Error('missing degraded chapter');
    }
    await testDb.db.orm.public.Chapter.where({ id: degradedCh2.id }).updateFirst({
      status: PublishStatus.Draft,
    });

    const shelfRes = await app.inject({
      method: 'GET',
      url: '/user/shelf',
      headers: { cookie },
    });
    expect(shelfRes.statusCode).toBe(200);
    const itemsById = new Map(
      shelfRes
        .json<{
          items: Array<{
            work: { id: number; publishedChapterCount: number };
            readingProgress: {
              chapterId: number | null;
              chapterIndex: number | null;
              chapterAvailable: boolean;
            } | null;
          }>;
        }>()
        .items.map((item) => [item.work.id, item]),
    );

    expect(itemsById.get(unreadWork.id)).toMatchObject({
      work: { publishedChapterCount: 2 },
      readingProgress: null,
    });
    expect(itemsById.get(activeWork.id)).toMatchObject({
      work: { publishedChapterCount: 3 },
      readingProgress: {
        chapterId: activeChapters[2]?.id,
        chapterIndex: 3,
        chapterAvailable: true,
      },
    });
    expect(itemsById.get(degradedWork.id)).toMatchObject({
      work: { publishedChapterCount: 1 },
      readingProgress: {
        chapterId: null,
        chapterIndex: null,
        chapterAvailable: false,
      },
    });
  });
});
