import { describe, expect, it, vi } from 'vitest';

import { ResourceType } from '@moelian/contracts/common';
import type { DbTransactionClient, Tag } from '@moelian/db';
import { Status } from '@moelian/db';

import type { CosService } from '../../../src/infra/cos/cos.service.ts';
import { ResourceUrlService } from '../../../src/modules/resources/resource-url.service.ts';
import type { ResourcesService } from '../../../src/modules/resources/resources.service.ts';
import { TagsMapper } from '../../../src/modules/tags/tags.mapper.ts';
import type {
  TagsRepository,
  TagWithCover,
  TagWithCoverAndWorkCount,
} from '../../../src/modules/tags/tags.repository.ts';
import { TagsService } from '../../../src/modules/tags/tags.service.ts';

const createTagFixture = (
  overrides?: Partial<TagWithCoverAndWorkCount>,
): TagWithCoverAndWorkCount => ({
  id: 5,
  content: '校园',
  cover_id: null,
  created_at: new Date('2026-11-01T00:00:00.000Z'),
  updated_at: new Date('2026-11-02T00:00:00.000Z'),
  deleted_at: null,
  Cover: null,
  workTags: [{ id: 1 }, { id: 2 }],
  ...overrides,
});

const createTagsHarness = () => {
  const repository = {
    runTransaction: vi.fn<(fn: (tx: DbTransactionClient) => Promise<unknown>) => Promise<unknown>>(
      async (fn) => fn({} as DbTransactionClient),
    ),
    listForAdmin:
      vi.fn<() => Promise<{ readonly items: Array<TagWithCover>; readonly total: number }>>(),
    listAllWithEnabledWorkCount: vi.fn<() => Promise<Array<TagWithCoverAndWorkCount>>>(),
    findActiveById: vi.fn<(id: number) => Promise<TagWithCover | null>>(),
    findActiveByContent: vi.fn<(content: string) => Promise<Tag | null>>(),
    create: vi.fn<() => Promise<Tag>>(),
    update: vi.fn<() => Promise<void>>(),
    countBoundWorks: vi.fn<(tagId: number) => Promise<number>>(),
    softDelete: vi.fn<() => Promise<void>>(),
    countValidWorksByIds: vi.fn<(ids: ReadonlyArray<number>) => Promise<number>>(),
    syncWorkBindings: vi.fn<() => Promise<{ readonly added: number; readonly removed: number }>>(),
    countValidTagsByIds: vi.fn<(ids: ReadonlyArray<number>) => Promise<number>>(),
    findActiveByIds: vi.fn<(ids: ReadonlyArray<number>) => Promise<Array<Tag>>>(),
  };

  const resourcesService = {
    enableInTx: vi.fn<() => Promise<void>>().mockResolvedValue(),
    disableInTx: vi.fn<() => Promise<void>>().mockResolvedValue(),
    swapResourceInTx: vi.fn<() => Promise<void>>().mockResolvedValue(),
  };

  const cos = {
    getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
  } as unknown as CosService;

  const mapper = new TagsMapper(new ResourceUrlService(cos));
  const service = new TagsService(
    repository as unknown as TagsRepository,
    mapper,
    resourcesService as unknown as ResourcesService,
  );
  return { service, repository, resourcesService };
};

describe('TagsService', () => {
  it('3 处标签查询均直接消费 include 的 Cover，消除 N+1 资源查询', async () => {
    const { service, repository } = createTagsHarness();
    const withCover = createTagFixture({
      id: 7,
      content: '奇幻',
      cover_id: 99,
      Cover: {
        id: 99,
        type: ResourceType.Cover,
        key: 'Cover/tag-7.webp',
        name: 'tag-7',
        ext: 'webp',
        size: 1024,
        created_at: new Date(),
        updated_at: new Date(),
        status: Status.Enable,
        cleanup_claimed_at: null,
      },
      workTags: [{ id: 10 }],
    });
    const withoutCover = createTagFixture({ id: 5, content: '校园', Cover: null, workTags: [] });

    repository.listAllWithEnabledWorkCount.mockResolvedValue([withCover, withoutCover]);
    repository.listForAdmin.mockResolvedValue({ items: [withCover, withoutCover], total: 2 });

    const pub = await service.listAllPublic();
    expect(pub).toEqual([
      {
        id: 7,
        content: '奇幻',
        coverUrl: 'https://cdn.example.com/Cover/tag-7.webp',
        workTotal: 1,
      },
      { id: 5, content: '校园', coverUrl: 'https://cdn.example.com/Default/Cover', workTotal: 0 },
    ]);

    const adminAll = await service.listAllAdmin();
    expect(adminAll[0]?.coverUrl).toBe('https://cdn.example.com/Cover/tag-7.webp');
    expect(adminAll[1]?.coverUrl).toBe('https://cdn.example.com/Default/Cover');

    const adminPage = await service.listForAdmin({ page: 1, limit: 20 });
    expect(adminPage.total).toBe(2);
    expect(adminPage.items[0]?.coverUrl).toBe('https://cdn.example.com/Cover/tag-7.webp');
    expect(repository.listAllWithEnabledWorkCount).toHaveBeenCalledTimes(2);
    expect(repository.listForAdmin).toHaveBeenCalledTimes(1);
  });

  it('创建与更新校验名称唯一，删除拦截仍有关联作品的标签（TAG_IN_USE）', async () => {
    const { service, repository, resourcesService } = createTagsHarness();
    repository.findActiveByContent.mockResolvedValueOnce(createTagFixture());
    await expect(service.create({ content: '校园' })).rejects.toMatchObject({
      code: 'TAG_CONFLICT',
      status: 409,
    });

    repository.findActiveById.mockResolvedValueOnce(createTagFixture({ id: 5, cover_id: 12 }));
    repository.countBoundWorks.mockResolvedValueOnce(3);
    await expect(service.delete(5)).rejects.toMatchObject({
      code: 'TAG_IN_USE',
      status: 409,
    });

    repository.findActiveById.mockResolvedValueOnce(createTagFixture({ id: 5, cover_id: 12 }));
    repository.countBoundWorks.mockResolvedValueOnce(0);
    repository.softDelete.mockResolvedValueOnce();
    await service.delete(5);
    expect(repository.softDelete).toHaveBeenCalledWith(5, expect.any(Date), expect.any(Object));
    expect(resourcesService.disableInTx).toHaveBeenCalledWith([12], expect.any(Object));
  });

  it('批量同步作品绑定按最后一次提交去重，并校验目标作品均有效', async () => {
    const { service, repository } = createTagsHarness();
    repository.findActiveById.mockResolvedValue(createTagFixture({ id: 5 }));
    repository.countValidWorksByIds.mockResolvedValueOnce(2);
    repository.syncWorkBindings.mockResolvedValueOnce({ added: 1, removed: 1 });

    const result = await service.syncWorks(5, [
      { workId: 101, bound: true },
      { workId: 101, bound: false },
      { workId: 102, bound: true },
    ]);

    expect(result).toEqual({ added: 1, removed: 1 });
    expect(repository.syncWorkBindings).toHaveBeenCalledWith(5, [102], [101]);

    repository.countValidWorksByIds.mockResolvedValueOnce(1);
    await expect(
      service.syncWorks(5, [
        { workId: 101, bound: true },
        { workId: 9999, bound: true },
      ]),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', status: 400 });
  });
});
