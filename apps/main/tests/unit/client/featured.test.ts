import { describe, expect, it } from 'vitest';

import { ContentType, LengthType, SerialStatus, TagKind } from '@moelian/contracts/common';
import type { PublicFeaturedItem } from '@moelian/contracts/public';
import {
  resolveFeaturedCardTheme,
  resolveFeaturedCuratorInitial,
  resolveFeaturedPrimaryTag,
  resolveFeaturedSlotOffset,
} from '~/lib/home/featured';
import { resolveChapterReadPath } from '~/utils/workRoutes';

const createFeaturedItem = (overrides: Partial<PublicFeaturedItem> = {}): PublicFeaturedItem => ({
  work: {
    id: 12,
    title: '可爱同盟',
    coverUrl: null,
    author: '作者',
    group: null,
    contentType: ContentType.Manga,
    lengthType: LengthType.Long,
    serialStatus: SerialStatus.Serializing,
    description: '简介',
    tags: [
      { id: 1, name: 'HE', kind: TagKind.Ending },
      { id: 2, name: '校园', kind: TagKind.Genre },
    ],
    publishedChapterCount: 5,
    lastChapterSortOrder: 5,
    lastChapterPublishedAt: '2026-12-28T10:00:00.000Z',
  },
  firstChapterId: 101,
  headline: '强烈安利！',
  curator: { nickname: '小橘子', avatarUrl: null },
  ...overrides,
});

describe('featured 首页精选轮播工具函数', () => {
  it('按动态条数（1 / 2 / 3 / 5 / 8）准确计算桌面端扇形轮播槽位偏移', () => {
    expect(resolveFeaturedSlotOffset(0, 0, 0)).toBeNull();
    expect(resolveFeaturedSlotOffset(0, 0, 1)).toBe(0);
    expect([0, 1].map((i) => resolveFeaturedSlotOffset(i, 0, 2))).toEqual([0, 1]);
    expect([0, 1].map((i) => resolveFeaturedSlotOffset(i, 1, 2))).toEqual([1, 0]);
    expect([0, 1, 2].map((i) => resolveFeaturedSlotOffset(i, 0, 3))).toEqual([0, 1, -1]);
    expect([0, 1, 2, 3].map((i) => resolveFeaturedSlotOffset(i, 0, 4))).toEqual([0, 1, null, -1]);
    expect([0, 1, 2, 3, 4].map((i) => resolveFeaturedSlotOffset(i, 0, 5))).toEqual([
      0, 1, 2, -2, -1,
    ]);
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((i) => resolveFeaturedSlotOffset(i, 0, 8))).toEqual([
      0,
      1,
      2,
      null,
      null,
      null,
      -2,
      -1,
    ]);
  });

  it('点击精选优先直达第 1 话/第 1 章阅读页，无已发布章节时回退详情页', () => {
    const mangaItem = createFeaturedItem();
    expect(resolveChapterReadPath(mangaItem.work, mangaItem.firstChapterId)).toBe(
      '/manga/chapter/101',
    );
    const novelItem = createFeaturedItem({
      work: { ...createFeaturedItem().work, id: 22, contentType: ContentType.Novel },
      firstChapterId: 205,
    });
    expect(resolveChapterReadPath(novelItem.work, novelItem.firstChapterId)).toBe(
      '/novel/chapter/205',
    );
    const fallbackItem = createFeaturedItem({ firstChapterId: null });
    expect(resolveChapterReadPath(fallbackItem.work, fallbackItem.firstChapterId)).toBe(
      '/manga/12',
    );
  });

  it('优先提取类型标签并正确兜底推荐人首字与配色主题', () => {
    expect(resolveFeaturedPrimaryTag(createFeaturedItem())).toBe('校园');
    expect(
      resolveFeaturedPrimaryTag(
        createFeaturedItem({
          work: { ...createFeaturedItem().work, tags: [] },
        }),
      ),
    ).toBeNull();
    expect(resolveFeaturedCuratorInitial('  小橘子 ')).toBe('小');
    expect(resolveFeaturedCuratorInitial('   ')).toBe('橘');
    expect(resolveFeaturedCardTheme(0)).toEqual(resolveFeaturedCardTheme(5));
  });
});
