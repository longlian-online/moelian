import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { listForWeb } from '#server/repository/work';
import { ContentType } from '~~/generated/prisma/client';
import type { Prisma } from '~~/generated/prisma/client';

const OR_EXISTS_PATTERN = /\)\s*OR\s*EXISTS/;

const db = vi.hoisted(() => ({
  $queryRaw: vi.fn<(query: Prisma.Sql) => Promise<Array<{ id: number }>>>(),
  work: {
    findMany: vi.fn<(args?: Prisma.WorkFindManyArgs) => Promise<Array<{ id: number }>>>(),
    count: vi.fn<(args?: Prisma.WorkCountArgs) => Promise<number>>(),
  },
  tag: {
    findMany: vi.fn<(args?: Prisma.TagFindManyArgs) => Promise<Array<{ content: string }>>>(),
  },
}));

const firstRawQuery = (): Prisma.Sql => {
  const query = db.$queryRaw.mock.calls[0]?.[0];
  if (!query) throw new Error('expected $queryRaw call');
  return query;
};
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('useDB', () => db);
  vi.stubGlobal('pagination', ({ page, limit }: { page: number; limit: number }) => ({
    skip: (page - 1) * limit,
    take: limit,
  }));
  db.$queryRaw.mockResolvedValue([{ id: 2 }, { id: 1 }]);
  db.work.findMany.mockResolvedValue([{ id: 1 }, { id: 2 }]);
  db.work.count.mockResolvedValue(30);
  db.tag.findMany.mockResolvedValue([{ content: '百合' }]);
});

afterEach(() => vi.unstubAllGlobals());

describe('首页作品排序', () => {
  test('默认在分页前按最新可见章节时间排序，并保留数据库排序', async () => {
    const result = await listForWeb({
      type: ContentType.Manga,
      page: { page: 3, limit: 24 },
    });
    expect(db.$queryRaw).toHaveBeenCalledOnce();
    const query = firstRawQuery();
    expect(query.text).toContain('ORDER BY c."work_id", c."id" DESC');
    expect(query.text).toContain('c."deleted_at" IS NULL');
    expect(query.text).toContain('c."status" = \'Enable\'');
    expect(query.text).toContain('ORDER BY latest."created_at" DESC NULLS LAST, w."id" DESC');
    expect(query.values.slice(-2)).toEqual([24, 48]);
    expect(db.work.findMany.mock.calls[0]?.[0]?.where?.id).toEqual({ in: [2, 1] });
    expect(db.work.findMany.mock.calls[0]?.[0]?.skip).toBeUndefined();
    expect(result.list.map((item) => item.id)).toEqual([2, 1]);
    expect(result.total).toBe(30);
  });

  test('排序查询保留类型、关键词、标签和软删除筛选，并绑定用户输入', async () => {
    await listForWeb({
      type: ContentType.Novel,
      page: { page: 1, limit: 24 },
      key: "a'bc",
      tags: ['百合'],
    });
    expect(db.$queryRaw).toHaveBeenCalledOnce();
    const query = firstRawQuery();
    expect(query.text).toContain('w."deleted_at" IS NULL');
    expect(query.text).toContain('w."status" = \'Enable\'');
    expect(query.text).toContain('w."group" ILIKE');
    expect(query.text).toContain('"WorkTags"');
    expect(query.text).toContain('t."deleted_at" IS NULL');
    expect(query.text).not.toContain("a'bc");
    expect(query.values).toContain('Novel');
    expect(query.values).toContain("%a'bc%");
    expect(query.values).toContain('百合');
  });

  test('发布时间仍使用作品创建时间分页', async () => {
    await listForWeb({
      type: ContentType.Manga,
      page: { page: 2, limit: 24 },
      sortType: 'PUBLISH',
    });
    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(db.work.findMany.mock.calls[0]?.[0]).toMatchObject({
      orderBy: { created_at: 'desc' },
      skip: 24,
      take: 24,
    });
  });

  test('未指定 type 时跨漫画与小说混合查询，支持按汉化组检索', async () => {
    await listForWeb({
      page: { page: 1, limit: 24 },
      key: '九九组',
    });
    const query = firstRawQuery();
    expect(query.text).not.toContain('w."content_type"');
    expect(query.text).toContain(
      '(w."title" ILIKE $1 OR w."author" ILIKE $2 OR w."group" ILIKE $3)',
    );
    expect(query.values.slice(0, 3)).toEqual(['%九九组%', '%九九组%', '%九九组%']);
    expect(db.work.count.mock.calls[0]?.[0]?.where).not.toHaveProperty('content_type');
    expect(db.work.count.mock.calls[0]?.[0]?.where?.OR).toEqual([
      { title: { contains: '九九组', mode: 'insensitive' } },
      { author: { contains: '九九组', mode: 'insensitive' } },
      { group: { contains: '九九组', mode: 'insensitive' } },
    ]);
  });

  test('没有当前页作品时不查询详情', async () => {
    db.$queryRaw.mockResolvedValue([]);
    const result = await listForWeb({
      type: ContentType.Manga,
      page: { page: 3, limit: 24 },
    });
    expect(result).toEqual({ list: [], total: 30 });
    expect(db.work.findMany).not.toHaveBeenCalled();
  });
});

describe('作品标签匹配', () => {
  test('PUBLISH 未传 tagMatchMode 时默认匹配全部标签', async () => {
    db.tag.findMany.mockResolvedValue([{ content: '百合' }, { content: '校园' }]);

    await listForWeb({
      type: ContentType.Manga,
      page: { page: 1, limit: 24 },
      sortType: 'PUBLISH',
      tags: ['百合', '校园'],
    });

    const options = db.work.findMany.mock.calls[0]?.[0];
    const andFilters = options?.where?.AND;
    const tagGroup = Array.isArray(andFilters) ? andFilters[0] : undefined;

    expect(tagGroup?.AND).toHaveLength(2);
    expect(tagGroup?.AND).toMatchObject([
      { workTags: { some: { tag: { content: '百合' } } } },
      { workTags: { some: { tag: { content: '校园' } } } },
    ]);
  });

  test('PUBLISH 使用 ANY 时匹配任意一个标签', async () => {
    db.tag.findMany.mockResolvedValue([{ content: '百合' }, { content: '校园' }]);

    await listForWeb({
      type: ContentType.Manga,
      page: { page: 1, limit: 24 },
      sortType: 'PUBLISH',
      key: '测试',
      tags: ['百合', '校园'],
      tagMatchMode: 'ANY',
    });

    const options = db.work.findMany.mock.calls[0]?.[0];
    const andFilters = options?.where?.AND;
    const tagGroup = Array.isArray(andFilters) ? andFilters[0] : undefined;

    expect(tagGroup?.OR).toHaveLength(2);
    expect(options?.where?.OR).toEqual([
      { title: { contains: '测试', mode: 'insensitive' } },
      { author: { contains: '测试', mode: 'insensitive' } },
      { group: { contains: '测试', mode: 'insensitive' } },
    ]);
  });

  test('UPDATE 使用 ANY 时原始 SQL 用 OR 连接标签条件', async () => {
    db.tag.findMany.mockResolvedValue([{ content: '百合' }, { content: '校园' }]);

    await listForWeb({
      type: ContentType.Manga,
      page: { page: 1, limit: 24 },
      tags: ['百合', '校园'],
      tagMatchMode: 'ANY',
    });

    const query = firstRawQuery();

    expect(query.text.match(/EXISTS/g)).toHaveLength(2);
    expect(query.text).toMatch(OR_EXISTS_PATTERN);
    expect(query.values).toEqual(expect.arrayContaining(['百合', '校园']));
  });

  test('UPDATE 使用 ALL 时原始 SQL 保持全部标签条件', async () => {
    db.tag.findMany.mockResolvedValue([{ content: '百合' }, { content: '校园' }]);

    await listForWeb({
      type: ContentType.Manga,
      page: { page: 1, limit: 24 },
      tags: ['百合', '校园'],
      tagMatchMode: 'ALL',
    });

    const query = firstRawQuery();

    expect(query.text.match(/EXISTS/g)).toHaveLength(2);
    expect(query.text).not.toMatch(OR_EXISTS_PATTERN);
    expect(query.values).toEqual(expect.arrayContaining(['百合', '校园']));
  });
});
describe('管理端作品列表筛选与排序', () => {
  const listInput = {
    pagination: { page: 1, limit: 10 },
  };

  beforeEach(() => {
    db.work.findMany.mockResolvedValue([]);
    db.work.count.mockResolvedValue(0);
  });

  test('按已绑定筛选时用关系 some 过滤', async () => {
    const { listForAdmin } = await import('#server/repository/work');
    await listForAdmin({
      ...listInput,
      tagBinding: { tagId: 7, bound: true },
    });

    expect(db.work.count.mock.calls[0]?.[0]?.where?.workTags).toEqual({
      some: { tag_id: 7 },
    });
  });

  test('按未绑定筛选时用关系 none 过滤', async () => {
    const { listForAdmin } = await import('#server/repository/work');
    await listForAdmin({
      ...listInput,
      tagBinding: { tagId: 7, bound: false },
    });

    expect(db.work.count.mock.calls[0]?.[0]?.where?.workTags).toEqual({
      none: { tag_id: 7 },
    });
  });

  test('只传 tagId 时不过滤绑定状态', async () => {
    const { listForAdmin } = await import('#server/repository/work');
    await listForAdmin({ ...listInput, tagBinding: { tagId: 7 } });

    expect(db.work.count.mock.calls[0]?.[0]?.where?.workTags).toBeUndefined();
  });

  test('按普通列排序时先按该列、再按 id 倒序', async () => {
    const { listForAdmin } = await import('#server/repository/work');
    await listForAdmin({
      ...listInput,
      sort: { key: 'title', order: 'asc' },
    });

    expect(db.work.findMany.mock.calls[0]?.[0]?.orderBy).toEqual([
      { title: 'asc' },
      { id: 'desc' },
    ]);
  });

  test('按绑定状态排序时只把当前页需要的作品查出来', async () => {
    const { listForAdmin } = await import('#server/repository/work');
    db.work.count.mockResolvedValueOnce(3).mockResolvedValueOnce(20);

    await listForAdmin({
      ...listInput,
      pagination: { page: 2, limit: 10 },
      tagBinding: { tagId: 7 },
      sort: { key: 'bound', order: 'asc' },
    });

    const queries = db.work.findMany.mock.calls.map((call) => call[0]);
    // 已绑定只有 3 件，第 2 页整体落在未绑定段的第 7 件之后
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatchObject({ skip: 7, take: 10 });
    expect(queries[0]?.where?.workTags).toEqual({ none: { tag_id: 7 } });
  });

  test('按绑定状态排序且当前页跨两段时分两次取并拼接', async () => {
    const { listForAdmin } = await import('#server/repository/work');
    db.work.count.mockResolvedValueOnce(2).mockResolvedValueOnce(20);
    db.work.findMany
      .mockResolvedValueOnce([{ id: 1 }, { id: 2 }])
      .mockResolvedValueOnce([{ id: 3 }, { id: 4 }]);

    const result = await listForAdmin({
      ...listInput,
      pagination: { page: 1, limit: 4 },
      tagBinding: { tagId: 7 },
      sort: { key: 'bound', order: 'asc' },
    });

    const queries = db.work.findMany.mock.calls.map((call) => call[0]);
    expect(queries[0]).toMatchObject({ skip: 0, take: 2 });
    expect(queries[0]?.where?.workTags).toEqual({ some: { tag_id: 7 } });
    expect(queries[1]).toMatchObject({ skip: 0, take: 2 });
    expect(queries[1]?.where?.workTags).toEqual({ none: { tag_id: 7 } });
    expect(result.total).toBe(22);
    expect(result.list.map((item) => item.id)).toEqual([1, 2, 3, 4]);
  });
});
