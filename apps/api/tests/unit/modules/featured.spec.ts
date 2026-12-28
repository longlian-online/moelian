import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { AdminsMapper } from '#modules/admins/admins.mapper.ts';
import { AdminsService } from '#modules/admins/admins.service.ts';
import { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { AnalyticsMapper } from '#modules/analytics/analytics.mapper.ts';
import { AnalyticsRepository } from '#modules/analytics/analytics.repository.ts';
import { AppConfigsService } from '#modules/app-configs/app-configs.service.ts';
import { FeaturedService } from '#modules/featured/featured.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { SessionsService } from '#modules/sessions/sessions.service.ts';
import { WorksMapper } from '#modules/works/works.mapper.ts';
import { WorksRepository } from '#modules/works/works.repository.ts';
import { WorksService } from '#modules/works/works.service.ts';
import {
  AccountStatus,
  ContentType,
  LengthType,
  PublishStatus,
  ResourceStatus,
  ResourceType,
  SerialStatus,
} from '@moelian/db';

import { createFakeOrchestrator, createFakeStorage } from '../../helpers/fake-storage.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

describe('FeaturedService（AppConfig 快照 + 管理员头像解析 + 动态条数精选）', () => {
  let testDb: PgliteTestDb;
  let featuredService: FeaturedService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    const storage = createFakeStorage();
    const orchestrator = createFakeOrchestrator();
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    } as unknown as AppLoggerService;
    const envConfig = {
      redis: { keyPrefix: 'test' },
    } as unknown as AppConfigService;

    const resourceUrlService = new ResourceUrlService(storage);
    const resourcesService = new ResourcesService(
      testDb.db,
      storage,
      orchestrator,
      logger,
      resourceUrlService,
    );
    const sessionsService = new SessionsService(testDb.db);
    const adminsService = new AdminsService(
      testDb.db,
      sessionsService,
      resourcesService,
      new AdminsMapper(resourceUrlService),
    );
    const analyticsQueryService = new AnalyticsQueryService(
      testDb.db,
      new AnalyticsRepository(testDb.db),
      new AnalyticsMapper(resourceUrlService),
    );
    const worksService = new WorksService(
      testDb.db,
      new WorksRepository(testDb.db),
      new WorksMapper(resourceUrlService),
      resourcesService,
      analyticsQueryService,
    );
    const appConfigsService = new AppConfigsService(testDb.db, null, envConfig, logger);

    featuredService = new FeaturedService(appConfigsService, worksService, adminsService);
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('支持空配置、动态条数保存、管理员头像与首话解析，以及作品下架与推荐人删除兜底', async () => {
    expect(await featuredService.listPublic()).toEqual({ items: [] });
    expect(await featuredService.getAdminState()).toEqual({
      version: null,
      updatedAt: null,
      operatorNickname: null,
      items: [],
    });

    const avatarResource = await testDb.db.resource.create({
      data: {
        type: ResourceType.Avatar,
        key: 'Avatar/curator-1.webp',
        size: 1024n,
        status: ResourceStatus.Active,
      },
    });
    const curatorA = await testDb.db.admin.create({
      data: {
        username: 'curator_a',
        nickname: '小橘子安利官',
        password: 'hash',
        avatar_id: avatarResource.id,
        status: AccountStatus.Active,
      },
    });
    const curatorB = await testDb.db.admin.create({
      data: {
        username: 'curator_b',
        nickname: '红茶馆试毒员',
        password: 'hash',
        status: AccountStatus.Active,
      },
    });
    const disabledAdmin = await testDb.db.admin.create({
      data: {
        username: 'curator_off',
        nickname: '停用账号',
        password: 'hash',
        status: AccountStatus.Disabled,
      },
    });

    const workA = await testDb.db.work.create({
      data: {
        title: '可爱同盟',
        content_type: ContentType.Manga,
        author: '作者A',
        description: '校园日常百合',
        length_type: LengthType.Long,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Published,
      },
    });
    const workB = await testDb.db.work.create({
      data: {
        title: '冬日茶话会',
        content_type: ContentType.Novel,
        author: '作者B',
        description: '治愈短篇',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Completed,
        status: PublishStatus.Published,
      },
    });
    const draftWork = await testDb.db.work.create({
      data: {
        title: '未上架草稿',
        content_type: ContentType.Manga,
        author: '作者C',
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Draft,
      },
    });

    const prod1 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/feat-1',
        size: 1024n,
        status: ResourceStatus.Active,
      },
    });
    const prod2 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/feat-2',
        size: 1024n,
        status: ResourceStatus.Active,
      },
    });
    const ch1 = await testDb.db.chapter.create({
      data: {
        work_id: workA.id,
        title: '第一话',
        sort_order: 1,
        status: PublishStatus.Published,
        product_id: prod1.id,
        published_at: new Date('2026-12-28T01:00:00.000Z'),
      },
    });
    await testDb.db.chapter.create({
      data: {
        work_id: workA.id,
        title: '第二话',
        sort_order: 2,
        status: PublishStatus.Published,
        product_id: prod2.id,
        published_at: new Date('2026-12-28T02:00:00.000Z'),
      },
    });

    // 校验拦截未上架作品与停用推荐人
    await expect(
      featuredService.updateAdminState(
        {
          items: [{ workId: draftWork.id, headline: '不应通过', curatorAdminId: curatorA.id }],
          note: '',
        },
        curatorA.id,
      ),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    await expect(
      featuredService.updateAdminState(
        {
          items: [{ workId: workA.id, headline: '不应通过', curatorAdminId: disabledAdmin.id }],
          note: '',
        },
        curatorA.id,
      ),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });

    // 保存 2 条精选：第 1 条配推荐人+推荐语，第 2 条留空文案与推荐人
    const saved = await featuredService.updateAdminState(
      {
        items: [
          { workId: workA.id, headline: '每一格分镜都细腻动人！', curatorAdminId: curatorA.id },
          { workId: workB.id, headline: '', curatorAdminId: null },
        ],
        note: '上线首批精选',
      },
      curatorA.id,
    );
    expect(saved.version).toBe(1);
    expect(saved.operatorNickname).toBe('小橘子安利官');
    expect(saved.items).toHaveLength(2);
    expect(saved.items[0]?.curator?.avatarUrl).toContain('Avatar/curator-1.webp');
    expect(saved.items[1]).toMatchObject({
      workId: workB.id,
      headline: '',
      curatorAdminId: null,
      curator: null,
    });

    const publicFeed = await featuredService.listPublic();
    expect(publicFeed.items).toHaveLength(2);
    expect(publicFeed.items[0]).toMatchObject({
      firstChapterId: ch1.id,
      headline: '每一格分镜都细腻动人！',
      curator: { nickname: '小橘子安利官' },
      work: { id: workA.id, title: '可爱同盟' },
    });
    expect(publicFeed.items[0]?.curator?.avatarUrl).toContain('Avatar/curator-1.webp');
    expect(publicFeed.items[1]).toMatchObject({
      firstChapterId: null,
      headline: null,
      curator: null,
      work: { id: workB.id, title: '冬日茶话会' },
    });

    // 为 workB 配置推荐人 curatorB 后软删除 curatorB，公开接口回落为 curator: null
    await featuredService.updateAdminState(
      {
        items: [
          { workId: workA.id, headline: '每一格分镜都细腻动人！', curatorAdminId: curatorA.id },
          { workId: workB.id, headline: '睡前必读治愈佳作', curatorAdminId: curatorB.id },
        ],
        note: '补充推荐人',
      },
      curatorA.id,
    );

    // workA 下架后公开接口自动过滤；curatorB 软删除后推荐人回落 null
    await testDb.db.work.update({
      where: { id: workA.id },
      data: { status: PublishStatus.Draft },
    });
    await testDb.db.admin.update({
      where: { id: curatorB.id },
      data: { deleted_at: new Date() },
    });

    const afterMutation = await featuredService.listPublic();
    expect(afterMutation.items).toHaveLength(1);
    expect(afterMutation.items[0]).toMatchObject({
      work: { id: workB.id },
      headline: '睡前必读治愈佳作',
      curator: null,
    });
  });
});
