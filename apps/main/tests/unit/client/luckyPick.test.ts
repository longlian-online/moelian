import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';
import { parse } from 'vue/compiler-sfc';

import { ContentType } from '@moelian/contracts/common';
import type { PublicWorkRandomOutput } from '@moelian/contracts/public';
import { LUCKY_PICK_EXCLUDE_LIMIT, recordLuckyPickHistory } from '~/lib/home/luckyPick';
import { resolveChapterReadPath, resolveWorkDetailPath } from '~/utils/workRoutes';

const createPick = (
  overrides?: Partial<{
    id: number;
    contentType: ContentType;
    firstChapterId: number | null;
  }>,
): PublicWorkRandomOutput => ({
  work: {
    id: overrides?.id ?? 42,
    title: '终将成为你',
    coverUrl: null,
    author: '仲谷鳰',
    group: null,
    contentType: overrides?.contentType ?? ContentType.Manga,
    lengthType: 'Short',
    serialStatus: 'Completed',
    description: '测试简介',
    tags: [],
    publishedChapterCount: 3,
    lastChapterSortOrder: 3,
    lastChapterPublishedAt: '2026-12-01T00:00:00.000Z',
  },
  firstChapterId: overrides?.firstChapterId === undefined ? 101 : overrides.firstChapterId,
});

describe('luckyPick 随机好书工具函数', () => {
  it('防重历史窗口追加不重复 ID、上限截断为 50 且回退命中历史时自动重置', () => {
    let history: Array<number> = [];
    for (let id = 1; id <= LUCKY_PICK_EXCLUDE_LIMIT + 5; id++) {
      history = recordLuckyPickHistory(history, id);
    }
    expect(history).toHaveLength(LUCKY_PICK_EXCLUDE_LIMIT);
    expect(history[0]).toBe(6);
    expect(history.at(-1)).toBe(LUCKY_PICK_EXCLUDE_LIMIT + 5);

    // 后端全量回退抽到历史内作品时，重置防重窗口开启新一轮
    expect(recordLuckyPickHistory(history, 20)).toEqual([20]);
  });

  it('直达阅读路径在有首章时跳转首章阅读器，无首章时回落详情页', () => {
    const mangaWithChapter = createPick({ contentType: ContentType.Manga, firstChapterId: 101 });
    expect(resolveChapterReadPath(mangaWithChapter.work, mangaWithChapter.firstChapterId)).toBe(
      '/manga/chapter/101',
    );
    const novelWithChapter = createPick({ contentType: ContentType.Novel, firstChapterId: 202 });
    expect(resolveChapterReadPath(novelWithChapter.work, novelWithChapter.firstChapterId)).toBe(
      '/novel/chapter/202',
    );
    const mangaNoChapter = createPick({
      id: 42,
      contentType: ContentType.Manga,
      firstChapterId: null,
    });
    expect(resolveChapterReadPath(mangaNoChapter.work, mangaNoChapter.firstChapterId)).toBe(
      '/manga/42',
    );
    const novelNoChapter = createPick({
      id: 55,
      contentType: ContentType.Novel,
      firstChapterId: null,
    });
    expect(resolveChapterReadPath(novelNoChapter.work, novelNoChapter.firstChapterId)).toBe(
      '/novel/55',
    );
    expect(resolveWorkDetailPath(novelNoChapter.work)).toBe('/novel/55');
  });
});

describe('HomeLuckyPick 组件结构与减少动效降级', () => {
  it('不依赖 JS isMobile 切换布局，且包含 prefers-reduced-motion 降级与正面立书封面', () => {
    const source = readFileSync(
      resolve(import.meta.dirname, '../../../app/components/home/HomeLuckyPick.vue'),
      'utf8',
    );
    const descriptor = parse(source).descriptor;
    const script = descriptor.scriptSetup?.content ?? '';
    const template = descriptor.template?.content ?? '';
    const style = descriptor.styles.map((s) => s.content).join('\n');

    expect(script).not.toContain('useDevice');
    expect(script).toContain('prefers-reduced-motion: reduce');
    expect(template).toContain('<Book3D');
    expect(template).toContain('<WorkCredits');
    expect(template).toContain('homepage');
    expect(style).toContain('height: 286px');
    expect(style).toContain('height: calc(1.75em * 3)');
    expect(style).toContain('@media (prefers-reduced-motion: reduce)');
    expect(style).toContain('@media (max-width: 760px)');
  });
});
