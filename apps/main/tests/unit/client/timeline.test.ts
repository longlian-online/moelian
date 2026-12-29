import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';
import { parse } from 'vue/compiler-sfc';

import { ContentType } from '@moelian/contracts/common';
import {
  filterVisibleTimelineDays,
  formatTimelineChapterBadge,
  formatTimelineDayLabel,
  formatTimelineMobileChapterText,
  formatTimelineShortDate,
  formatTimelineTime,
  isTimelineItemJustUpdated,
  resolveTimelineChapterSubtitle,
  resolveTimelineWorkPath,
  TIMELINE_DAYS_COUNT,
  TIMELINE_JUST_UPDATED_WINDOW_MS,
} from '~/utils/timeline';

describe('timeline 更新时间线格式化工具', () => {
  it('默认拉取近 7 天并按站点时区准确输出今天/昨天/周几与 MM-DD', () => {
    expect(TIMELINE_DAYS_COUNT).toBe(7);
    expect(formatTimelineDayLabel('2026-12-28', 0)).toBe('今天');
    expect(formatTimelineDayLabel('2026-12-27', 1)).toBe('昨天');
    expect(formatTimelineDayLabel('2026-12-26', 2)).toBe('周六');
    expect(formatTimelineDayLabel('2026-12-25', 3)).toBe('周五');
    expect(formatTimelineShortDate('2026-12-28')).toBe('12-28');
  });

  it('按站点时区格式化 HH:mm 并按类型拼接章节文案与去重副标题', () => {
    // UTC 12:00 对应上海 20:00
    expect(formatTimelineTime('2026-12-28T12:00:00.000Z')).toBe('20:00');
    expect(formatTimelineTime('invalid')).toBe('--:--');

    expect(formatTimelineChapterBadge(ContentType.Manga, 78)).toBe('第 78 话');
    expect(formatTimelineChapterBadge(ContentType.Novel, 24)).toBe('第 24 章');
    expect(formatTimelineMobileChapterText(ContentType.Manga, 78)).toBe('更新至第 78 话');
    expect(formatTimelineMobileChapterText(ContentType.Novel, 24)).toBe('更新至第 24 章');

    expect(resolveTimelineChapterSubtitle(ContentType.Manga, 78, '樱子的寒假计划')).toBe(
      '樱子的寒假计划',
    );
    expect(resolveTimelineChapterSubtitle(ContentType.Manga, 78, '第 78 话')).toBe('');
    expect(resolveTimelineChapterSubtitle(ContentType.Novel, 24, '第24章')).toBe('');
  });

  it('仅对当天 6 小时内更新标记刚刚更新并生成作品详情链接', () => {
    const now = Date.parse('2026-12-28T12:00:00.000Z');
    expect(isTimelineItemJustUpdated('2026-12-28T10:30:00.000Z', 0, now)).toBe(true);
    expect(
      isTimelineItemJustUpdated(
        new Date(now - TIMELINE_JUST_UPDATED_WINDOW_MS - 1000).toISOString(),
        0,
        now,
      ),
    ).toBe(false);
    expect(isTimelineItemJustUpdated('2026-12-28T11:50:00.000Z', 1, now)).toBe(false);

    expect(
      resolveTimelineWorkPath({
        work: {
          id: 9,
          title: '作品',
          coverUrl: null,
          author: '作者',
          group: null,
          contentType: ContentType.Novel,
          lengthType: 'Short',
          serialStatus: 'Completed',
          description: '',
          tags: [],
          publishedChapterCount: 1,
          lastChapterSortOrder: 1,
          lastChapterPublishedAt: null,
        },
      }),
    ).toBe('/novel/9');
  });

  it('过滤掉无更新日期且保留原始相对下标，七天均无更新时返回空列表', () => {
    const sampleItem = {
      work: {
        id: 1,
        title: '测试作品',
        coverUrl: null,
        author: '作者',
        group: null,
        contentType: ContentType.Manga,
        lengthType: 'Short' as const,
        serialStatus: 'Serializing' as const,
        description: '',
        tags: [],
        publishedChapterCount: 2,
        lastChapterSortOrder: 2,
        lastChapterPublishedAt: '2026-12-27T10:00:00.000Z',
      },
      latestChapterId: 10,
      latestChapterTitle: '第 2 话',
      latestChapterSortOrder: 2,
      updatedAt: '2026-12-27T10:00:00.000Z',
    };

    const visible = filterVisibleTimelineDays([
      { date: '2026-12-28', count: 0, items: [] },
      { date: '2026-12-27', count: 1, items: [sampleItem] },
      { date: '2026-12-26', count: 0, items: [] },
      { date: '2026-12-25', count: 1, items: [sampleItem] },
    ]);
    expect(visible.map((entry) => [entry.day.date, entry.originalIndex])).toEqual([
      ['2026-12-27', 1],
      ['2026-12-25', 3],
    ]);
    expect(
      visible.map((entry) => formatTimelineDayLabel(entry.day.date, entry.originalIndex)),
    ).toEqual(['昨天', '周五']);

    expect(
      filterVisibleTimelineDays([
        { date: '2026-12-28', count: 0, items: [] },
        { date: '2026-12-27', count: 0, items: [] },
      ]),
    ).toEqual([]);
  });
});

describe('HomeUpdateTimeline 双端纯 CSS 响应式与降级契约', () => {
  it('不依赖 JS isMobile 切换布局，且包含 760px 响应式规则与 prefers-reduced-motion 降级', () => {
    const source = readFileSync(
      resolve(import.meta.dirname, '../../../app/components/home/HomeUpdateTimeline.vue'),
      'utf8',
    );
    const descriptor = parse(source).descriptor;
    const script = descriptor.scriptSetup?.content ?? '';
    const style = descriptor.styles.map((s) => s.content).join('\n');

    expect(script).not.toContain('useDevice');
    expect(style).toContain('@media (max-width: 760px)');
    expect(style).toContain('@media (prefers-reduced-motion: reduce)');
  });
});
