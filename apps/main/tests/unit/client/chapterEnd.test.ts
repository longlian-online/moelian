import { describe, expect, it } from 'vitest';

import { SerialStatus } from '@moelian/contracts/common';
import { resolveChapterEndState } from '~/utils/chapterEnd';

describe('resolveChapterEndState', () => {
  it('漫画非末章时展示下一话主入口与上下章、作品详情导航', () => {
    const state = resolveChapterEndState({
      contentType: 'manga',
      currentChapter: { id: 10, sortOrder: 2, title: '相遇' },
      prevChapter: { id: 9, sortOrder: 1, title: '序幕' },
      nextChapter: { id: 11, sortOrder: 3, title: '告白' },
      serialStatus: SerialStatus.Serializing,
      workPath: '/manga/42',
    });

    expect(state).toEqual({
      hasNext: true,
      currentTitle: '第2话 相遇',
      statusLabel: '本话已读完',
      heading: '第3话 告白',
      subtitle: '继续阅读下一章',
      primaryAction: {
        label: '下一章',
        to: '/manga/chapter/11',
      },
      prevAction: {
        label: '上一章',
        to: '/manga/chapter/9',
      },
      workAction: {
        label: '作品详情',
        to: '/manga/42',
      },
      homeAction: {
        label: '返回首页',
        to: '/',
      },
    });
  });

  it('小说第一章无上一章时隐藏上一章入口', () => {
    const state = resolveChapterEndState({
      contentType: 'novel',
      currentChapter: { id: 101, sortOrder: 1, title: '第一章 雨夜' },
      prevChapter: null,
      nextChapter: { id: 102, sortOrder: 2, title: '第二章 晴空' },
      serialStatus: SerialStatus.Completed,
      workPath: '/novel/7',
    });

    expect(state.hasNext).toBe(true);
    expect(state.statusLabel).toBe('本章已读完');
    expect(state.currentTitle).toBe('第一章 雨夜');
    expect(state.heading).toBe('第二章 晴空');
    expect(state.primaryAction).toEqual({
      label: '下一章',
      to: '/novel/chapter/102',
    });
    expect(state.prevAction).toBeNull();
    expect(state.workAction).toEqual({
      label: '作品详情',
      to: '/novel/7',
    });
  });

  it('已完结作品末章展示全篇已读完并将主行动切换为返回作品详情', () => {
    const state = resolveChapterEndState({
      contentType: 'manga',
      currentChapter: { id: 20, sortOrder: 12, title: '最终话' },
      prevChapter: { id: 19, sortOrder: 11, title: '第十一话' },
      nextChapter: null,
      serialStatus: SerialStatus.Completed,
      workPath: '/manga/42',
    });

    expect(state.hasNext).toBe(false);
    expect(state.statusLabel).toBe('本话已读完');
    expect(state.heading).toBe('全篇已读完');
    expect(state.subtitle).toBe('没有下一章了');
    expect(state.primaryAction).toEqual({
      label: '返回作品详情',
      to: '/manga/42',
    });
    expect(state.workAction).toBeNull();
    expect(state.prevAction).toEqual({
      label: '上一章',
      to: '/manga/chapter/19',
    });
  });

  it('连载中作品末章展示已追平最新章提示', () => {
    const state = resolveChapterEndState({
      contentType: 'novel',
      currentChapter: { id: 300, sortOrder: 25, title: '最新章' },
      nextChapter: null,
      serialStatus: SerialStatus.Serializing,
      workPath: '/novel/88',
    });

    expect(state.hasNext).toBe(false);
    expect(state.heading).toBe('已追平最新章');
    expect(state.subtitle).toBe('没有下一章了，敬请期待后续更新');
    expect(state.primaryAction).toEqual({
      label: '返回作品详情',
      to: '/novel/88',
    });
  });

  it('缺少连载状态或占位章节时兜底展示已是最后一章且不拼凑无效章节标题', () => {
    const state = resolveChapterEndState({
      contentType: 'novel',
      currentChapter: { id: 0, sortOrder: 0, title: '正在加载' },
      nextChapter: null,
      serialStatus: null,
      workPath: '/novel',
    });

    expect(state.hasNext).toBe(false);
    expect(state.currentTitle).toBe('');
    expect(state.heading).toBe('已是最后一章');
    expect(state.subtitle).toBe('没有下一章了');
    expect(state.primaryAction.to).toBe('/novel');
  });
});
