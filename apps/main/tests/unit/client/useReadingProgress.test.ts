// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useReadingProgress } from '~/composables/useReadingProgress';

describe('useReadingProgress', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('保存并恢复漫画物理页码', () => {
    const { getProgress, saveMangaProgress } = useReadingProgress();

    saveMangaProgress({
      chapterId: 12,
      chapterNo: 3,
      pageIndex: 8,
      totalPages: 20,
    });

    const progress = getProgress('manga', 12);
    expect(progress?.chapterNo).toBe(3);
    expect(progress?.position).toEqual({
      kind: 'manga',
      pageIndex: 8,
      totalPages: 20,
    });
  });

  it('将越界进度限制在有效范围内', () => {
    const { getProgress, saveMangaProgress, saveNovelProgress } = useReadingProgress();

    saveMangaProgress({
      chapterId: 13,
      chapterNo: 4,
      pageIndex: 99,
      totalPages: 10,
    });
    saveNovelProgress({
      chapterId: 14,
      chapterNo: 5,
      percentage: 1.5,
      anchorIndex: 7.8,
      offsetRatio: -1,
    });

    expect(getProgress('manga', 13)?.position).toMatchObject({ pageIndex: 9 });
    expect(getProgress('novel', 14)?.position).toMatchObject({
      percentage: 1,
      anchorIndex: 7,
      offsetRatio: 0,
    });
  });

  it('从作品章节列表中选择最近更新的记录', () => {
    const { findLatestProgress, saveNovelProgress } = useReadingProgress();
    const dateSpy = vi.spyOn(Date, 'now');

    dateSpy.mockReturnValueOnce(100);
    saveNovelProgress({
      chapterId: 21,
      chapterNo: 1,
      percentage: 0.8,
      anchorIndex: 4,
      offsetRatio: 0.2,
    });
    dateSpy.mockReturnValueOnce(200);
    saveNovelProgress({
      chapterId: 22,
      chapterNo: 2,
      percentage: 0.1,
      anchorIndex: 1,
      offsetRatio: 0,
    });

    expect(findLatestProgress('novel', [21, 22])?.chapterId).toBe(22);
    dateSpy.mockRestore();
  });

  it('忽略损坏的本地数据', () => {
    localStorage.setItem('moelian:reading-progress:v1', '{broken');
    const { getProgress } = useReadingProgress();
    expect(getProgress('manga', 1)).toBeNull();
  });

  it('区分游客与账号归属，支持认领游客记录、清理账号进度与按 workId 移除', () => {
    const {
      getProgress,
      listGuestProgress,
      saveMangaProgress,
      saveNovelProgress,
      claimGuestProgress,
      clearUserProgress,
      removeWorkProgress,
    } = useReadingProgress();

    saveMangaProgress({
      workId: 10,
      chapterId: 101,
      chapterNo: 1,
      pageIndex: 2,
      totalPages: 12,
    });
    saveNovelProgress({
      ownerUserId: 1,
      workId: 20,
      chapterId: 201,
      chapterNo: 2,
      percentage: 0.5,
      anchorIndex: 5,
      offsetRatio: 0.1,
    });

    // listGuestProgress 仅返回游客记录，不泄漏已登录用户记录
    expect(listGuestProgress().map((record) => record.workId)).toEqual([10]);

    // 账号 2 登录后清理其他账号（账号 1）的本地记录，保留游客记录以待合并
    clearUserProgress(2);
    expect(getProgress('novel', 201)).toBeNull();
    expect(listGuestProgress().map((record) => record.workId)).toEqual([10]);

    // 合并成功后将游客记录归属给账号 2，避免切号后再次合并
    claimGuestProgress(2);
    expect(listGuestProgress()).toEqual([]);
    expect(getProgress('manga', 101)?.ownerUserId).toBe(2);

    // 登出清理全部已登录记录
    clearUserProgress();
    expect(getProgress('manga', 101)).toBeNull();

    // removeWorkProgress 按 workId 删除
    saveMangaProgress({ workId: 30, chapterId: 301, chapterNo: 1, pageIndex: 1, totalPages: 5 });
    saveMangaProgress({ workId: 40, chapterId: 401, chapterNo: 1, pageIndex: 1, totalPages: 5 });
    removeWorkProgress([30]);
    expect(getProgress('manga', 301)).toBeNull();
    expect(getProgress('manga', 401)?.workId).toBe(40);
  });

  it('seedFromCloudProgress 拦截跨类型错配并按同归属时间戳回填', () => {
    const { getProgress, saveNovelProgress, seedFromCloudProgress } = useReadingProgress();

    // 漫画进度不能写入 novel 槽位（防止 /novel/<漫画ID> 错链污染）
    seedFromCloudProgress(
      10,
      'novel',
      {
        chapterId: 501,
        chapterTitle: '第1话',
        chapterIndex: 1,
        chapterAvailable: true,
        position: { kind: 'manga', pageIndex: 3, totalPages: 15 },
        lastReadAt: '2026-12-16T12:00:00.000Z',
      },
      7,
    );
    expect(getProgress('novel', 501)).toBeNull();

    // 章节不可用时跳过
    seedFromCloudProgress(
      10,
      'novel',
      {
        chapterId: null,
        chapterTitle: null,
        chapterIndex: null,
        chapterAvailable: false,
        position: { kind: 'novel', percentage: 0.4, anchorIndex: 2, offsetRatio: 0.1 },
        lastReadAt: '2026-12-16T12:00:00.000Z',
      },
      7,
    );

    // 正常回填
    seedFromCloudProgress(
      10,
      'novel',
      {
        chapterId: 502,
        chapterTitle: '第2章',
        chapterIndex: 2,
        chapterAvailable: true,
        position: { kind: 'novel', percentage: 0.6, anchorIndex: 6, offsetRatio: 0.3 },
        lastReadAt: '2026-12-16T12:00:00.000Z',
      },
      7,
    );
    expect(getProgress('novel', 502)).toMatchObject({
      ownerUserId: 7,
      workId: 10,
      chapterId: 502,
      chapterNo: 2,
      position: { kind: 'novel', percentage: 0.6, anchorIndex: 6, offsetRatio: 0.3 },
    });

    // 同账号本地进度更新时，旧云端进度不覆盖
    const dateSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-17T00:00:00.000Z'));
    saveNovelProgress({
      ownerUserId: 7,
      workId: 10,
      chapterId: 502,
      chapterNo: 2,
      percentage: 0.9,
      anchorIndex: 10,
      offsetRatio: 0.5,
    });
    seedFromCloudProgress(
      10,
      'novel',
      {
        chapterId: 502,
        chapterTitle: '第2章',
        chapterIndex: 2,
        chapterAvailable: true,
        position: { kind: 'novel', percentage: 0.3, anchorIndex: 3, offsetRatio: 0.1 },
        lastReadAt: '2026-12-16T12:00:00.000Z',
      },
      7,
    );
    expect(getProgress('novel', 502)?.position).toMatchObject({ percentage: 0.9 });
    dateSpy.mockRestore();
  });
});
