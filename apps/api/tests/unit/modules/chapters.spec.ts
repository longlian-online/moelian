import { describe, expect, it, vi } from 'vitest';

import { ContentType, ResourceType, SerialStatus, Status } from '@moelian/db';
import type { Chapter, DbTransactionClient, Resource } from '@moelian/db';

import type { CosService } from '../../../src/infra/cos/cos.service.ts';
import type { AnalyticsQueryService } from '../../../src/modules/analytics/analytics-query.service.ts';
import { ChaptersMapper } from '../../../src/modules/chapters/chapters.mapper.ts';
import type {
  ChaptersRepository,
  EnabledChapterWithWork,
  PublishAllResult,
} from '../../../src/modules/chapters/chapters.repository.ts';
import { ChaptersService } from '../../../src/modules/chapters/chapters.service.ts';
import { ResourceUrlService } from '../../../src/modules/resources/resource-url.service.ts';
import type { ResourcesService } from '../../../src/modules/resources/resources.service.ts';

const createChapterFixture = (overrides?: Partial<Chapter>): Chapter => ({
  id: 10,
  biz_no: '0195a000-0000-7000-8000-000000000010',
  work_id: 1,
  no: 1,
  priority: 10,
  title: '第一话',
  total_page: 24,
  product_id: 100,
  content_id: null,
  content_type: ContentType.Manga,
  status: Status.Enable,
  uploader_id: 1,
  created_at: new Date('2026-11-01T00:00:00.000Z'),
  updated_at: null,
  deleted_at: null,
  ...overrides,
});

const createResourceFixture = (overrides?: Partial<Resource>): Resource => ({
  id: 100,
  type: ResourceType.ExtractManga,
  key: 'ExtractManga/w1/c1/',
  name: 'c1',
  ext: '',
  size: 1024,
  created_at: new Date(),
  updated_at: new Date(),
  status: Status.Enable,
  cleanup_claimed_at: null,
  ...overrides,
});

const createChaptersHarness = () => {
  const repository = {
    runTransaction: vi.fn<(fn: (tx: DbTransactionClient) => Promise<unknown>) => Promise<unknown>>(
      async (fn) => fn({} as DbTransactionClient),
    ),
    listForAdmin:
      vi.fn<() => Promise<{ readonly items: Array<Chapter>; readonly total: number }>>(),
    findActiveById: vi.fn<(id: number) => Promise<Chapter | null>>(),
    findEnabledWithWorkById: vi.fn<(id: number) => Promise<EnabledChapterWithWork | null>>(),
    listVisibleForWorkIndex: vi.fn<(workId: number) => Promise<Array<Chapter>>>(),
    findLatestVisibleByWorkId: vi.fn<(workId: number) => Promise<Chapter | null>>(),
    listLatestVisibleByWorkIds: vi.fn<() => Promise<Array<Chapter>>>(),
    countActiveByWorkId: vi.fn<(workId: number) => Promise<number>>(),
    updateStatus: vi.fn<() => Promise<void>>(),
    softDelete: vi.fn<() => Promise<void>>(),
    publishAllReady: vi.fn<(workId: number) => Promise<PublishAllResult | null>>(),
  };

  const cos = {
    getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
    getDirAllObjectUrls: vi.fn<(prefix: string) => Promise<Array<string>>>(),
    getDirAllObjectUrlMap:
      vi.fn<(prefix: string) => Promise<Array<{ readonly key: string; readonly url: string }>>>(),
  };

  const resourcesService = {
    findById: vi.fn<(id: number, status?: Status) => Promise<Resource | null>>(),
    disableInTx: vi.fn<() => Promise<void>>().mockResolvedValue(),
  };

  const analyticsQueryService = {
    chapterVisitCounts: vi.fn<() => Promise<Map<number, number>>>(),
  };

  const mapper = new ChaptersMapper();
  const service = new ChaptersService(
    repository as unknown as ChaptersRepository,
    mapper,
    cos as unknown as CosService,
    resourcesService as unknown as ResourcesService,
    new ResourceUrlService(cos as unknown as CosService),
    analyticsQueryService as unknown as AnalyticsQueryService,
  );

  return { service, repository, cos, resourcesService, analyticsQueryService };
};

describe('ChaptersService', () => {
  it('公开阅读完整兼容漫画目录、新版小说 urlMap 与旧版小说 DOCX url 双格式', async () => {
    const { service, repository, cos, resourcesService } = createChaptersHarness();
    const baseWork = {
      id: 1,
      title: '测试作品',
      author: '作者',
      serial_status: SerialStatus.Serializing,
    };
    repository.listVisibleForWorkIndex.mockResolvedValue([createChapterFixture()]);

    // 1. 漫画章节
    repository.findEnabledWithWorkById.mockResolvedValueOnce({
      ...createChapterFixture({ content_type: ContentType.Manga, product_id: 100 }),
      Work: baseWork,
    });
    resourcesService.findById.mockResolvedValueOnce(
      createResourceFixture({ id: 100, key: 'ExtractManga/w1/c1/' }),
    );
    cos.getDirAllObjectUrls.mockResolvedValueOnce([
      'https://cdn.example.com/ExtractManga/w1/c1/1.webp',
    ]);

    const mangaContent = await service.getPublicContent(10);
    expect(mangaContent.contentType).toBe('Manga');
    expect(mangaContent.manga?.urls).toEqual(['https://cdn.example.com/ExtractManga/w1/c1/1.webp']);

    // 2. 新版小说（product_id → ExtractNovel urlMap）
    repository.findEnabledWithWorkById.mockResolvedValueOnce({
      ...createChapterFixture({
        content_type: ContentType.Novel,
        product_id: 200,
        content_id: null,
      }),
      Work: baseWork,
    });
    resourcesService.findById.mockResolvedValueOnce(
      createResourceFixture({
        id: 200,
        type: ResourceType.ExtractNovel,
        key: 'ExtractNovel/w1/c1/',
      }),
    );
    cos.getDirAllObjectUrlMap.mockResolvedValueOnce([
      { key: 'index', url: 'https://cdn.example.com/ExtractNovel/w1/c1/index.json' },
      { key: 'pic1', url: 'https://cdn.example.com/ExtractNovel/w1/c1/pic1.webp' },
    ]);

    const newNovelContent = await service.getPublicContent(10);
    expect(newNovelContent.novel?.urlMap).toEqual({
      index: 'https://cdn.example.com/ExtractNovel/w1/c1/index.json',
      pic1: 'https://cdn.example.com/ExtractNovel/w1/c1/pic1.webp',
    });

    // 3. 旧版小说（content_id → 单 DOCX 文件 url）
    repository.findEnabledWithWorkById.mockResolvedValueOnce({
      ...createChapterFixture({
        content_type: ContentType.Novel,
        product_id: null,
        content_id: 300,
      }),
      Work: baseWork,
    });
    resourcesService.findById.mockResolvedValueOnce(
      createResourceFixture({ id: 300, type: ResourceType.Novel, key: 'Novel/legacy.docx' }),
    );

    const legacyNovelContent = await service.getPublicContent(10);
    expect(legacyNovelContent.novel?.url).toBe('https://cdn.example.com/Novel/legacy.docx');
  });

  it('上架前强制校验 productReady，删除同步禁用 content_id 与 product_id 资源', async () => {
    const { service, repository, resourcesService, analyticsQueryService } =
      createChaptersHarness();

    repository.findActiveById.mockResolvedValueOnce(
      createChapterFixture({ content_type: ContentType.Manga, product_id: null, content_id: 9 }),
    );
    await expect(service.updateStatus(10, Status.Enable)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_READY',
      status: 409,
    });

    // 旧版小说仅凭 content_id 也允许上架
    repository.findActiveById.mockResolvedValueOnce(
      createChapterFixture({ content_type: ContentType.Novel, product_id: null, content_id: 9 }),
    );
    repository.updateStatus.mockResolvedValueOnce();
    await service.updateStatus(10, Status.Enable);
    expect(repository.updateStatus).toHaveBeenCalledWith(10, Status.Enable);

    repository.findActiveById.mockResolvedValueOnce(
      createChapterFixture({ id: 10, content_id: 9, product_id: 100 }),
    );
    repository.softDelete.mockResolvedValueOnce();
    await service.delete(10);
    expect(repository.softDelete).toHaveBeenCalledWith(10, expect.any(Date), expect.any(Object));
    expect(resourcesService.disableInTx).toHaveBeenCalledWith([9, 100], expect.any(Object));

    repository.listForAdmin.mockResolvedValueOnce({
      items: [createChapterFixture({ id: 10, product_id: 100 })],
      total: 1,
    });
    analyticsQueryService.chapterVisitCounts.mockResolvedValueOnce(new Map([[10, 42]]));
    const adminList = await service.listForAdmin({ page: 1, limit: 20 });
    expect(adminList.items[0]?.viewCount).toBe(42);
    expect(adminList.items[0]?.productReady).toBe(true);
  });
});
