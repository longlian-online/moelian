// cspell:ignore Анна
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { AnalyticsMapper } from '#modules/analytics/analytics.mapper.ts';
import { AnalyticsRepository } from '#modules/analytics/analytics.repository.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { WorksMapper } from '#modules/works/works.mapper.ts';
import { WorksRepository } from '#modules/works/works.repository.ts';
import { WorksService } from '#modules/works/works.service.ts';
import { buildWorkSearchCompactFields, ContentType } from '@moelian/contracts/common';
import { AccountStatus, LengthType, PublishStatus, SerialStatus, TagKind } from '@moelian/db';

import { createFakeOrchestrator, createFakeStorage } from '../../helpers/fake-storage.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

describe('WorksRepository & WorksService 公开作品搜索与相关性排序', () => {
  let testDb: PgliteTestDb;
  let repository: WorksRepository;
  let service: WorksService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    repository = new WorksRepository(testDb.db);
    const analyticsRepository = new AnalyticsRepository(testDb.db);
    const storage = createFakeStorage();
    const orchestrator = createFakeOrchestrator();
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    } as unknown as AppLoggerService;
    const resourceUrlService = new ResourceUrlService(storage);
    const resourcesService = new ResourcesService(
      testDb.db,
      storage,
      orchestrator,
      logger,
      resourceUrlService,
    );
    const analyticsQueryService = new AnalyticsQueryService(
      testDb.db,
      analyticsRepository,
      new AnalyticsMapper(resourceUrlService),
    );
    service = new WorksService(
      testDb.db,
      repository,
      new WorksMapper(resourceUrlService),
      resourcesService,
      analyticsQueryService,
    );
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  const createWork = async (input: {
    title: string;
    author: string;
    group?: string | null;
    contentType?: ContentType;
    lengthType?: LengthType;
    serialStatus?: SerialStatus;
    status?: PublishStatus;
    deletedAt?: Date | null;
    createdAt?: Date;
    publishedAt?: Date | null;
    lastChapterPublishedAt?: Date | null;
    tagIds?: Array<number>;
  }) => {
    const work = await testDb.db.work.create({
      data: {
        title: input.title,
        author: input.author,
        group: input.group ?? null,
        ...buildWorkSearchCompactFields({
          title: input.title,
          author: input.author,
          group: input.group ?? null,
        }),
        content_type: input.contentType ?? ContentType.Novel,
        length_type: input.lengthType ?? LengthType.Long,
        serial_status: input.serialStatus ?? SerialStatus.Serializing,
        status: input.status ?? PublishStatus.Published,
        deleted_at: input.deletedAt ?? null,
        created_at: input.createdAt ?? new Date('2026-01-01T00:00:00.000Z'),
        published_at: input.publishedAt === undefined ? null : input.publishedAt,
        last_chapter_published_at:
          input.lastChapterPublishedAt === undefined
            ? new Date('2026-06-01T00:00:00.000Z')
            : input.lastChapterPublishedAt,
      },
      select: { id: true },
    });
    if (input.tagIds && input.tagIds.length > 0) {
      await testDb.db.workTag.createMany({
        data: input.tagIds.map((tagId) => ({ work_id: work.id, tag_id: tagId })),
      });
    }
    return work.id;
  };

  it('WorksService 建改自动维护检索派生列，且 listPublicSummariesByIds 不返回内部检索列', async () => {
    const creator = await testDb.db.admin.create({
      data: {
        username: 'search_sync_admin',
        nickname: '管理员',
        password: 'unused-hash-placeholder',
        status: AccountStatus.Active,
      },
    });
    const genre = await testDb.db.tag.create({ data: { name: '校园', kind: TagKind.Genre } });

    const created = await service.create(
      {
        title: '我怎麼可能成為你的戀人，不行不行！',
        contentType: ContentType.Novel,
        author: 'みかみてれん',
        group: '百合漢化組',
        description: '',
        lengthType: LengthType.Long,
        serialStatus: SerialStatus.Serializing,
        tagIds: [genre.id],
      },
      creator.id,
    );

    const afterCreate = await testDb.db.work.findUnique({
      where: { id: created.id },
      select: {
        search_title_compact: true,
        search_author_compact: true,
        search_group_compact: true,
      },
    });
    expect(afterCreate).toEqual({
      search_title_compact: '我怎么可能成为你的恋人不行不行',
      search_author_compact: 'みかみてれん',
      search_group_compact: '百合汉化组',
    });

    await service.update(created.id, {
      title: '銀色的結晶',
      contentType: ContentType.Novel,
      author: 'Alice',
      group: null,
      description: '',
      lengthType: LengthType.Long,
      serialStatus: SerialStatus.Serializing,
      coverId: null,
      tagIds: [genre.id],
    });
    const afterUpdate = await testDb.db.work.findUnique({
      where: { id: created.id },
      select: {
        search_title_compact: true,
        search_author_compact: true,
        search_group_compact: true,
      },
    });
    expect(afterUpdate).toEqual({
      search_title_compact: '银色的结晶',
      search_author_compact: 'alice',
      search_group_compact: '',
    });

    const publishedId = await createWork({ title: '晴空下的图书馆', author: '林雾' });
    const summaryMap = await service.listPublicSummariesByIds([publishedId]);
    expect(summaryMap.get(publishedId)?.title).toBe('晴空下的图书馆');
  });

  it('严格按 T1 > T2 > T3 > T4 > T4b > T5-A 六档排序，低层级与次字段叠加永不跨档反超', async () => {
    const groupT1Id = await createWork({
      title: '无关标题A',
      author: '无关作者A',
      group: '星海月光奇幻',
    });
    const titleT2Id = await createWork({
      title: '星海月光奇幻物语',
      author: '星海月光奇幻作者',
      group: '星海月光奇幻汉化组',
    });
    const authorT3Id = await createWork({
      title: '无关标题C',
      author: '某星海月光奇幻老师',
    });
    const titleT4Id = await createWork({
      title: '奇幻的月光与星海',
      author: '奇幻的月光与星海',
      group: '奇幻的月光与星海',
    });
    const crossT4bId = await createWork({
      title: '星海奇幻传说',
      author: '月光老师',
    });
    const titleT5Id = await createWork({
      title: '星海与月光的故事',
      author: '星海与月光',
      group: '星海与月光',
    });

    const result = await repository.listForPublic({
      page: 1,
      limit: 20,
      key: '星海月光奇幻',
      sortType: 'UPDATE',
    });
    expect(result.total).toBe(6);
    expect(result.items.map((item) => item.id)).toEqual([
      groupT1Id,
      titleT2Id,
      authorT3Id,
      titleT4Id,
      crossT4bId,
      titleT5Id,
    ]);
    expect(result.items[0]).not.toHaveProperty('search_title_compact');
  });

  it('覆盖核心业务样例与负例拦截：繁简、跨标点、乱序、T5-A/T5-B、T6 间隔排序、跨字段单字、西里尔、纯符号与零宽字符', async () => {
    const mainWorkId = await createWork({
      title: '我怎么可能成为你的恋人，不行不行！（※不是不可能！？）',
      author: 'みかみてれん',
      group: '百合汉化组',
    });
    const shortLoverId = await createWork({
      title: '我怎么可能成为你的恋人',
      author: 'みかみてれん',
    });
    const libraryLoverId = await createWork({
      title: '图书馆的恋人',
      author: '普通作者',
    });
    const groupOnlySummerId = await createWork({
      title: '初夏',
      author: '作者A',
      group: '星火汉化组',
    });
    const groupOnlyWinterId = await createWork({
      title: '冬天',
      author: '作者B',
      group: '百合汉化组',
    });
    const unrelatedNoiseId = await createWork({
      title: '不行啊学姐',
      author: '测试作者',
      group: '行可工作室',
    });
    const scatteredLoverId = await createWork({
      title: '恋爱中的两个人',
      author: '测试作者',
    });
    const gap1LoverId = await createWork({ title: '恋与人', author: '测试作者' });
    const gap2LoverId = await createWork({ title: '恋爱的人', author: '测试作者' });
    const snowExactId = await createWork({ title: '雪铁', author: '作者' });
    const snowPrefixId = await createWork({ title: '雪铁道', author: '作者' });
    const snowContainsId = await createWork({ title: '北方的雪铁道', author: '作者' });
    const snowAbbrevId = await createWork({ title: '雪国铁道旅人', author: '作者' });
    const snowFarId = await createWork({ title: '雪山深处的铁道', author: '作者' });
    const snowReversedId = await createWork({ title: '铁道上的雪', author: '作者' });
    const winterTeaId = await createWork({ title: '冬日茶话会', author: '周南' });
    const singlePair1Id = await createWork({ title: '初恋', author: 'Alice' });
    const singlePair2Id = await createWork({ title: '花子', author: 'Alice' });
    const nonMatchId = await createWork({ title: '花开', author: 'Alice' });
    const splitSingleId = await createWork({ title: '我的恋与人', author: '某人' });
    const cyrillicId = await createWork({ title: '恋人物语', author: 'Анна' });
    const onlyLoverId = await createWork({ title: '恋人', author: '普通作者' });
    const subsumedId = await createWork({ title: '恋人关系', author: '普通作者' });

    // 繁简 + 跨逗号连续命中(T3) 排在 T5-B 末词省略之前，且带逗号查询同样触发 T5-B
    for (const q of ['戀人不行', '恋人，不行']) {
      const res = await repository.listForPublic({
        page: 1,
        limit: 10,
        key: q,
        sortType: 'UPDATE',
      });
      expect(res.items[0]?.id).toBe(mainWorkId);
      expect(res.items.map((item) => item.id)).toContain(shortLoverId);
      expect(res.items.map((item) => item.id)).toContain(libraryLoverId);
      expect(res.items.map((item) => item.id)).not.toContain(unrelatedNoiseId);
      expect(res.items.map((item) => item.id)).not.toContain(subsumedId);
    }

    // 显式空格分词 恋人 不行 不触发 T5-B
    const explicitSpace = await repository.listForPublic({
      page: 1,
      limit: 10,
      key: '恋人 不行',
      sortType: 'UPDATE',
    });
    expect(explicitSpace.items.map((item) => item.id)).toEqual([mainWorkId]);

    // 搜 恋人不行 列表与联想顺序一致
    const shortList = await repository.listForPublic({
      page: 1,
      limit: 10,
      key: '恋人不行',
      sortType: 'UPDATE',
    });
    const shortSuggest = await repository.suggestForPublic('恋人不行');
    expect(shortSuggest.map((item) => item.id)).toEqual(shortList.items.map((item) => item.id));

    // T6 受限双字缩写：T1 > T2 > T3 > T6（且 T6 内按字符间隔升序）
    const snowList = await repository.listForPublic({
      page: 1,
      limit: 10,
      key: '雪铁',
      sortType: 'UPDATE',
    });
    const snowSuggest = await repository.suggestForPublic('雪铁');
    expect(snowList.items.map((item) => item.id)).toEqual([
      snowExactId,
      snowPrefixId,
      snowContainsId,
      snowAbbrevId,
      snowFarId,
    ]);
    expect(snowSuggest.map((item) => item.id)).toEqual(snowList.items.map((item) => item.id));
    expect(snowList.items.map((item) => item.id)).not.toContain(snowReversedId);

    // 搜 冬会：通过 T6 命中《冬日茶话会》
    const winterTea = await repository.listForPublic({
      page: 1,
      limit: 10,
      key: '冬会',
      sortType: 'UPDATE',
    });
    expect(winterTea.items.map((item) => item.id)).toEqual([winterTeaId]);

    // 倒序 铁雪 仅命中《铁道上的雪》
    const snowReverseQuery = await repository.listForPublic({
      page: 1,
      limit: 10,
      key: '铁雪',
      sortType: 'UPDATE',
    });
    expect(snowReverseQuery.items.map((item) => item.id)).toEqual([snowReversedId]);

    // 显式空格 恋人 汉化组 / 恋人 百合汉化组 保持原子词界，不误召回仅命中汉化组的作品
    const loverGroup = await repository.listForPublic({
      page: 1,
      limit: 10,
      key: '恋人 汉化组',
      sortType: 'UPDATE',
    });
    expect(loverGroup.items.map((item) => item.id)).toEqual([mainWorkId]);
    expect(loverGroup.items.map((item) => item.id)).not.toContain(groupOnlySummerId);
    expect(loverGroup.items.map((item) => item.id)).not.toContain(groupOnlyWinterId);

    const exactGroup = await repository.listForPublic({
      page: 1,
      limit: 10,
      key: '恋人 百合汉化组',
      sortType: 'UPDATE',
    });
    expect(exactGroup.items.map((item) => item.id)).toEqual([mainWorkId]);
    expect(exactGroup.items.map((item) => item.id)).not.toContain(groupOnlyWinterId);

    // 搜 恋人：T1/T3 严格排在 T6 之前，T6 内按间隔升序，且排除非标题开头的《我的恋与人》
    const loverExact = await repository.listForPublic({
      page: 1,
      limit: 20,
      key: '恋人',
      sortType: 'UPDATE',
    });
    const loverIds = loverExact.items.map((item) => item.id);
    expect(loverIds).not.toContain(splitSingleId);
    expect(loverIds.indexOf(onlyLoverId)).toBeLessThan(loverIds.indexOf(mainWorkId));
    expect(loverIds.indexOf(mainWorkId)).toBeLessThan(loverIds.indexOf(gap1LoverId));
    expect(loverIds.indexOf(gap1LoverId)).toBeLessThan(loverIds.indexOf(gap2LoverId));
    expect(loverIds.indexOf(gap2LoverId)).toBeLessThan(loverIds.indexOf(scatteredLoverId));

    // 乱序全词命中
    const reordered = await repository.listForPublic({
      page: 1,
      limit: 10,
      key: '不行恋人',
      sortType: 'UPDATE',
    });
    expect(reordered.items.map((item) => item.id)).toEqual([mainWorkId]);

    // T5-A（无空格与带逗号均支持）
    for (const q of ['恋人不行可以', '恋人不行，可以']) {
      const t5 = await repository.listForPublic({
        page: 1,
        limit: 10,
        key: q,
        sortType: 'UPDATE',
      });
      expect(t5.items.map((item) => item.id)).toEqual([mainWorkId]);
      expect(t5.items.map((item) => item.id)).not.toContain(unrelatedNoiseId);
      expect(t5.items.map((item) => item.id)).not.toContain(shortLoverId);
    }

    // 跨字段单字与无空格中/日混排 T4b
    const crossSingle = await repository.listForPublic({
      page: 1,
      limit: 10,
      key: '恋人 百',
      sortType: 'UPDATE',
    });
    expect(crossSingle.items.map((item) => item.id)).toEqual([mainWorkId]);

    const crossMixed = await repository.listForPublic({
      page: 1,
      limit: 10,
      key: '恋人みかみてれん',
      sortType: 'UPDATE',
    });
    expect(crossMixed.items.map((item) => item.id)).toEqual([shortLoverId, mainWorkId]);

    // 单字混合查询 恋a / a子
    const pair1 = await repository.listForPublic({
      page: 1,
      limit: 10,
      key: '恋a',
      sortType: 'UPDATE',
    });
    expect(pair1.items.map((item) => item.id)).toEqual([singlePair1Id]);

    const pair2 = await repository.listForPublic({
      page: 1,
      limit: 10,
      key: 'a子',
      sortType: 'UPDATE',
    });
    expect(pair2.items.map((item) => item.id)).toEqual([singlePair2Id]);
    expect(pair2.items.map((item) => item.id)).not.toContain(nonMatchId);

    // 空格分隔双单字 恋 人
    const splitSingle = await repository.listForPublic({
      page: 1,
      limit: 10,
      key: '恋 人',
      sortType: 'UPDATE',
    });
    expect(splitSingle.items.map((item) => item.id)).toContain(splitSingleId);
    expect(splitSingle.items.map((item) => item.id).indexOf(onlyLoverId)).toBeLessThan(
      splitSingle.items.map((item) => item.id).indexOf(splitSingleId),
    );

    // 西里尔保留
    const cyrillic = await repository.listForPublic({
      page: 1,
      limit: 10,
      key: '恋人Анна',
      sortType: 'UPDATE',
    });
    expect(cyrillic.items.map((item) => item.id)).toEqual([cyrillicId]);

    // 纯符号 ※ 直接匹配原字段
    const symbol = await repository.listForPublic({
      page: 1,
      limit: 10,
      key: '※',
      sortType: 'UPDATE',
    });
    expect(symbol.items.map((item) => item.id)).toEqual([mainWorkId]);

    // 重复词与包含词元负例
    expect(
      (
        await repository.listForPublic({
          page: 1,
          limit: 10,
          key: '恋人 恋人',
          sortType: 'UPDATE',
        })
      ).items,
    ).toEqual([]);
    expect(
      (
        await repository.listForPublic({
          page: 1,
          limit: 10,
          key: '恋人 恋人关系 奇幻冒险',
          sortType: 'UPDATE',
        })
      ).items.map((item) => item.id),
    ).not.toContain(subsumedId);

    // 纯零宽字符视为空查询，返回常规列表而非走 symbol_only
    const zeroWidth = await repository.listForPublic({
      page: 1,
      limit: 5,
      key: '\u200b\u2060',
      sortType: 'UPDATE',
    });
    expect(zeroWidth.total).toBe(23);
  });

  it('多词联想与列表按码点覆盖率排序，单字只参与全词匹配', async () => {
    const crossField = await createWork({ title: '星海与𠮷野', author: '月光夜', group: '冬' });
    const higher = await createWork({ title: '星海与月光夜', author: '作者' });
    const lower = await createWork({ title: '𠮷野的星海', author: '作者' });
    await createWork({ title: '冬日月光夜', author: '作者' });

    const key = '𠮷野 星海 月光夜 冬';
    const list = await repository.listForPublic({ page: 1, limit: 8, key, sortType: 'UPDATE' });
    const suggestions = await repository.suggestForPublic(key);
    const expected = [crossField, higher, lower];
    expect(list.total).toBe(expected.length);
    expect(list.items.map((item) => item.id)).toEqual(expected);
    expect(suggestions.map((item) => item.id)).toEqual(expected);
  });

  it('验证越界分页保留真实 total、PUBLISH 排序、列表与联想前 8 条一致、标签 ALL/ANY 并集去重与可见性复查', async () => {
    const schoolTag = await testDb.db.tag.create({ data: { name: '校园', kind: TagKind.Genre } });
    const sweetTag = await testDb.db.tag.create({ data: { name: '甜宠', kind: TagKind.Genre } });
    const fantasyTag = await testDb.db.tag.create({ data: { name: '奇幻', kind: TagKind.Genre } });

    const createdIds: Array<number> = [];
    for (let i = 1; i <= 10; i++) {
      const tagIds =
        i <= 2
          ? [schoolTag.id, sweetTag.id]
          : i === 3
            ? [schoolTag.id]
            : i === 4
              ? [fantasyTag.id]
              : [sweetTag.id];
      const id = await createWork({
        title: `百合日常第${i}话`,
        author: '作者',
        contentType: i % 2 === 0 ? ContentType.Manga : ContentType.Novel,
        lengthType: i <= 3 ? LengthType.Short : LengthType.Long,
        serialStatus: i % 2 === 0 ? SerialStatus.Completed : SerialStatus.Serializing,
        createdAt: new Date(Date.UTC(2026, 0, 11 - i)),
        publishedAt: new Date(Date.UTC(2026, 1, i)),
        lastChapterPublishedAt: new Date(Date.UTC(2026, 5, 11 - i)),
        tagIds,
      });
      createdIds.push(id);
    }
    const draftId = await createWork({
      title: '百合日常草稿',
      author: '作者',
      status: PublishStatus.Draft,
    });
    const deletedId = await createWork({
      title: '百合日常已删',
      author: '作者',
      deletedAt: new Date(),
    });

    const listUpdate = await repository.listForPublic({
      page: 1,
      limit: 8,
      key: '百合日常',
      sortType: 'UPDATE',
    });
    const suggest = await repository.suggestForPublic('百合日常');
    expect(listUpdate.total).toBe(10);
    expect(suggest.map((item) => item.id)).toEqual(listUpdate.items.map((item) => item.id));
    expect(listUpdate.items.map((item) => item.id)).not.toContain(draftId);
    expect(listUpdate.items.map((item) => item.id)).not.toContain(deletedId);

    const listPublish = await repository.listForPublic({
      page: 1,
      limit: 3,
      key: '百合日常',
      sortType: 'PUBLISH',
    });
    expect(listPublish.total).toBe(10);
    expect(listPublish.items.map((item) => item.id)).toEqual([
      createdIds[9],
      createdIds[8],
      createdIds[7],
    ]);

    // 带关键词检索时同样支持 lengthType / serialStatus 组合筛选
    const shortCompleted = await repository.listForPublic({
      page: 1,
      limit: 10,
      key: '百合日常',
      lengthType: LengthType.Short,
      serialStatus: SerialStatus.Completed,
      sortType: 'PUBLISH',
    });
    expect(shortCompleted.total).toBe(1);
    expect(shortCompleted.items.map((item) => item.id)).toEqual([createdIds[1]]);

    const outOfRange = await repository.listForPublic({
      page: 5,
      limit: 3,
      key: '百合日常',
      sortType: 'UPDATE',
    });
    expect(outOfRange).toEqual({ items: [], total: 10 });

    const allTags = await repository.listForPublic({
      page: 1,
      limit: 10,
      key: '百合日常',
      tags: ['校园', '甜宠', '校园'],
      tagMatchMode: 'ALL',
      sortType: 'UPDATE',
    });
    expect(allTags.total).toBe(2);
    expect(allTags.items.map((item) => item.id)).toEqual(createdIds.slice(0, 2));

    const anyTags = await repository.listForPublic({
      page: 1,
      limit: 20,
      key: '百合日常',
      tags: ['校园', '奇幻'],
      tagMatchMode: 'ANY',
      sortType: 'UPDATE',
    });
    expect(anyTags.total).toBe(4);
    expect(new Set(anyTags.items.map((item) => item.id)).size).toBe(4);
    expect(anyTags.items.map((item) => item.id)).toEqual([
      createdIds[0],
      createdIds[1],
      createdIds[2],
      createdIds[3],
    ]);

    const overlappingAny = await repository.listForPublic({
      page: 1,
      limit: 20,
      key: '百合日常',
      tags: ['校园', '甜宠'],
      tagMatchMode: 'ANY',
      sortType: 'UPDATE',
    });
    expect(overlappingAny.total).toBe(9);
    expect(new Set(overlappingAny.items.map((item) => item.id)).size).toBe(9);

    const missingInAny = await repository.listForPublic({
      page: 1,
      limit: 10,
      key: '百合日常',
      tags: ['校园', '不存在的标签'],
      tagMatchMode: 'ANY',
      sortType: 'UPDATE',
    });
    expect(missingInAny).toEqual({ items: [], total: 0 });

    const firstId = createdIds[0];
    expect(firstId).toBeDefined();
    const rechecked = await repository.findPublishedByOrderedIds([
      firstId ?? -1,
      draftId,
      deletedId,
    ]);
    expect(rechecked.map((item) => item.id)).toEqual([firstId]);
  });
});
