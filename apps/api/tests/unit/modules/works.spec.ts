import { describe, expect, it, vi } from 'vitest';

import { ContentType, LengthType, SerialStatus, Status } from '@moelian/db';
import type { Chapter, DbTransactionClient, Work } from '@moelian/db';

import type { CosService } from '../../../src/infra/cos/cos.service.ts';
import type { AnalyticsQueryService } from '../../../src/modules/analytics/analytics-query.service.ts';
import type { ChaptersService } from '../../../src/modules/chapters/chapters.service.ts';
import { ResourceUrlService } from '../../../src/modules/resources/resource-url.service.ts';
import type { ResourcesService } from '../../../src/modules/resources/resources.service.ts';
import type { TagsService } from '../../../src/modules/tags/tags.service.ts';
import { WorksMapper } from '../../../src/modules/works/works.mapper.ts';
import type {
  WorksRepository,
  WorkWithCoverAndTags,
} from '../../../src/modules/works/works.repository.ts';
import { WorksService } from '../../../src/modules/works/works.service.ts';

const createWorkFixture = (overrides?: Partial<WorkWithCoverAndTags>): WorkWithCoverAndTags => ({
  id: 1,
  biz_no: '0195a000-0000-7000-8000-000000000001',
  title: '星月物语',
  type_id: null,
  content_type: ContentType.Manga,
  author: '作者甲',
  group: '汉化组A',
  description: '简介',
  status: Status.Enable,
  serial_status: SerialStatus.Serializing,
  length_type: LengthType.Short,
  created_at: new Date('2026-11-01T00:00:00.000Z'),
  updated_at: new Date('2026-11-02T00:00:00.000Z'),
  deleted_at: null,
  creator_id: 1,
  cover_id: 50,
  Cover: null,
  workTags: [{ tag: { id: 3, content: '校园' } }],
  ...overrides,
});

const createWorksHarness = () => {
  const repository = {
    runTransaction: vi.fn<(fn: (tx: DbTransactionClient) => Promise<unknown>) => Promise<unknown>>(
      async (fn) => fn({} as DbTransactionClient),
    ),
    findActiveById: vi.fn<(id: number) => Promise<Work | null>>(),
    findActiveWithCoverAndTags: vi.fn<(id: number) => Promise<WorkWithCoverAndTags | null>>(),
    findPublishedWithCoverAndTags: vi.fn<(id: number) => Promise<WorkWithCoverAndTags | null>>(),
    countByTitle: vi.fn<(title: string, excludeId?: number) => Promise<number>>(),
    create: vi.fn<() => Promise<Work>>(),
    updateById: vi.fn<() => Promise<void>>(),
    updateCoverId: vi.fn<() => Promise<void>>(),
    updateStatus: vi.fn<() => Promise<void>>(),
    replaceWorkTags: vi.fn<() => Promise<void>>(),
    softDelete: vi.fn<() => Promise<void>>(),
    listForPublic:
      vi.fn<
        () => Promise<{ readonly items: Array<WorkWithCoverAndTags>; readonly total: number }>
      >(),
    listRecommendationsByTags: vi.fn<() => Promise<Array<WorkWithCoverAndTags>>>(),
    listForAdmin:
      vi.fn<
        () => Promise<{ readonly items: Array<WorkWithCoverAndTags>; readonly total: number }>
      >(),
  };

  const chaptersService = {
    listVisibleForWorkIndex: vi.fn<() => Promise<Array<Chapter>>>(),
    findLatestVisibleByWorkId: vi.fn<() => Promise<Chapter | null>>(),
    listLatestVisibleByWorkIds: vi.fn<() => Promise<Array<Chapter>>>(),
    workHasChapter: vi.fn<(workId: number) => Promise<boolean>>(),
    publishAllReady:
      vi.fn<
        (workId: number) => Promise<{ readonly published: number; readonly skipped: number }>
      >(),
  };

  const resourcesService = {
    swapResourceInTx: vi.fn<() => Promise<void>>().mockResolvedValue(),
    disableInTx: vi.fn<() => Promise<void>>().mockResolvedValue(),
  };

  const tagsService = {
    countValidTagsByIds: vi.fn<(ids: ReadonlyArray<number>) => Promise<number>>(),
  };

  const analyticsQueryService = {
    workVisitCounts:
      vi.fn<() => Promise<Map<number, { viewCount: number; chapterViewCount: number }>>>(),
  };

  const cos = {
    getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
  } as unknown as CosService;

  const mapper = new WorksMapper(new ResourceUrlService(cos));
  const service = new WorksService(
    repository as unknown as WorksRepository,
    mapper,
    chaptersService as unknown as ChaptersService,
    resourcesService as unknown as ResourcesService,
    tagsService as unknown as TagsService,
    analyticsQueryService as unknown as AnalyticsQueryService,
  );

  return {
    service,
    repository,
    chaptersService,
    resourcesService,
    tagsService,
    analyticsQueryService,
  };
};

describe('WorksService', () => {
  it('updateTags 修正 v1 Bug：作品不存在抛 NOT_FOUND，标签缺失抛 TAG_NOT_FOUND', async () => {
    const { service, repository, tagsService } = createWorksHarness();

    repository.findActiveById.mockResolvedValueOnce(null);
    await expect(service.updateTags(999, [1, 2])).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });

    repository.findActiveById.mockResolvedValueOnce(createWorkFixture());
    tagsService.countValidTagsByIds.mockResolvedValueOnce(1);
    await expect(service.updateTags(1, [1, 2])).rejects.toMatchObject({
      code: 'TAG_NOT_FOUND',
      status: 404,
    });

    repository.findActiveById.mockResolvedValueOnce(createWorkFixture());
    tagsService.countValidTagsByIds.mockResolvedValueOnce(2);
    repository.replaceWorkTags.mockResolvedValueOnce();
    await service.updateTags(1, [1, 2, 2]);
    expect(repository.replaceWorkTags).toHaveBeenCalledWith(1, [1, 2]);
  });

  it('创建作品查重标题，删除拦截仍有章节的作品（WORK_HAS_CHAPTERS）', async () => {
    const { service, repository, chaptersService, resourcesService } = createWorksHarness();

    repository.countByTitle.mockResolvedValueOnce(1);
    await expect(
      service.create(
        {
          title: '星月物语',
          contentType: ContentType.Manga,
          author: '作者',
          description: '简介',
          lengthType: LengthType.Short,
        },
        1,
      ),
    ).rejects.toMatchObject({ code: 'WORK_TITLE_CONFLICT', status: 409 });

    repository.findActiveById.mockResolvedValueOnce(createWorkFixture({ id: 1, cover_id: 50 }));
    chaptersService.workHasChapter.mockResolvedValueOnce(true);
    await expect(service.delete(1)).rejects.toMatchObject({
      code: 'WORK_HAS_CHAPTERS',
      status: 409,
    });

    repository.findActiveById.mockResolvedValueOnce(createWorkFixture({ id: 1, cover_id: 50 }));
    chaptersService.workHasChapter.mockResolvedValueOnce(false);
    repository.softDelete.mockResolvedValueOnce();
    await service.delete(1);
    expect(repository.softDelete).toHaveBeenCalledWith(1, expect.any(Date), expect.any(Object));
    expect(resourcesService.disableInTx).toHaveBeenCalledWith([50], expect.any(Object));
  });

  it('后台单作品详情返回 typeId / coverId / tagIds / updatedAt 及浏览量', async () => {
    const { service, repository, analyticsQueryService, chaptersService } = createWorksHarness();

    repository.findActiveWithCoverAndTags.mockResolvedValueOnce(createWorkFixture());
    analyticsQueryService.workVisitCounts.mockResolvedValueOnce(
      new Map([[1, { viewCount: 15, chapterViewCount: 80 }]]),
    );

    const detail = await service.getAdminDetail(1);
    expect(detail).toMatchObject({
      id: 1,
      typeId: null,
      coverId: 50,
      tagIds: [3],
      tags: ['校园'],
      viewCount: 15,
      chapterViewCount: 80,
      updatedAt: '2026-11-02T00:00:00.000Z',
    });

    chaptersService.publishAllReady.mockResolvedValueOnce({ published: 3, skipped: 1 });
    await expect(service.publishAllChapters(1)).resolves.toEqual({ published: 3, skipped: 1 });
  });
});
