import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WorkAnalyticsSearch } from '@/features/analytics/date-range';
import { WorkAnalyticsTab } from '@/features/analytics/WorkAnalyticsTab';
import { queryClient } from '@/lib/query-client';
import type {
  AnalyticsWorkChaptersOutput,
  AnalyticsWorkDetailOutput,
} from '@moelian/contracts/admin';
import type { ContentType } from '@moelian/contracts/common';

import { jsonResponse } from '../auth/auth-test-helpers';
import { resolveRequestUrl } from '../works/works-test-helpers';

const EMPTY_SEARCH: WorkAnalyticsSearch = {
  preset: undefined,
  start: undefined,
  end: undefined,
  analyticsSort: undefined,
  analyticsOrder: undefined,
  analyticsPage: undefined,
};

const createSampleWorkDetail = (contentType: ContentType): AnalyticsWorkDetailOutput => ({
  work: {
    id: 42,
    title: contentType === 'Novel' ? '夏末信笺' : '雨季列车停靠站',
    contentType,
    lengthType: 'Long',
    detailViews: 1_520,
    chapterViews: 6_840,
    completions: 5_130,
    attempts: 6_400,
    completedAttempts: 5_120,
    completionRate: 0.8,
    shareClicks: 240,
    quoteClicks: contentType === 'Novel' ? 95 : 0,
  },
  trend: [
    {
      date: '2026-12-04',
      detailViews: 620,
      chapterViews: 2_840,
      completions: 2_130,
      attempts: 2_700,
      completedAttempts: 2_160,
      completionRate: 0.8,
      shareClicks: 100,
      quoteClicks: contentType === 'Novel' ? 40 : 0,
    },
    {
      date: '2026-12-05',
      detailViews: 900,
      chapterViews: 4_000,
      completions: 3_000,
      attempts: 3_700,
      completedAttempts: 2_960,
      completionRate: 0.8,
      shareClicks: 140,
      quoteClicks: contentType === 'Novel' ? 55 : 0,
    },
  ],
});

const SAMPLE_CHAPTERS: AnalyticsWorkChaptersOutput = {
  items: [
    {
      id: 101,
      title: '第 1 话 · 初遇雨夜',
      sortOrder: 1,
      detailViews: 0,
      chapterViews: 3_200,
      completions: 2_880,
      attempts: 3_200,
      completedAttempts: 2_880,
      completionRate: 0.9,
      shareClicks: 12,
      quoteClicks: 45,
    },
    {
      id: 102,
      title: '第 2 话 · 站台重逢',
      sortOrder: 2,
      detailViews: 0,
      chapterViews: 2_400,
      completions: 1_680,
      attempts: 2_400,
      completedAttempts: 1_680,
      completionRate: 0.7,
      shareClicks: 8,
      quoteClicks: 50,
    },
  ],
  total: 2,
};

const renderWorkAnalyticsTab = (
  contentType: ContentType,
  initialSearch: WorkAnalyticsSearch = EMPTY_SEARCH,
  onSearchChangeSpy?: (patch: Partial<WorkAnalyticsSearch>) => void,
) => {
  const Harness = () => {
    const [search, setSearch] = useState<WorkAnalyticsSearch>(initialSearch);
    return (
      <QueryClientProvider client={queryClient}>
        <WorkAnalyticsTab
          contentType={contentType}
          search={search}
          workId={42}
          onSearchChange={(patch) => {
            onSearchChangeSpy?.(patch);
            setSearch((prev) => ({ ...prev, ...patch }));
          }}
        />
      </QueryClientProvider>
    );
  };

  return render(<Harness />);
};

beforeEach(() => {
  queryClient.clear();
  vi.stubGlobal('ResizeObserver', undefined);
});

afterEach(async () => {
  cleanup();
  await queryClient.cancelQueries();
  queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('WorkAnalyticsTab', () => {
  it('漫画作品渲染 4 项指标（完读率口径用 completedAttempts），且 workDetail 不含 contentType', async () => {
    const requestedUrls: Array<string> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = resolveRequestUrl(input);
        requestedUrls.push(url);
        if (url.includes('/admin/analytics/works/42/chapters')) {
          return jsonResponse(SAMPLE_CHAPTERS);
        }
        if (url.includes('/admin/analytics/works/42')) {
          return jsonResponse(createSampleWorkDetail('Manga'));
        }
        return jsonResponse({}, 404);
      }),
    );

    renderWorkAnalyticsTab('Manga');

    await screen.findByText('1,520');
    expect(screen.getByText('6,840')).toBeTruthy();
    expect(screen.getByText('80.0%')).toBeTruthy();
    expect(screen.getByText('读完 5,120 / 尝试 6,400')).toBeTruthy();
    expect(screen.getByText('240')).toBeTruthy();
    expect(screen.queryByText('选段点击')).toBeNull();
    expect(screen.queryByText('平均活跃停留时长')).toBeNull();

    const detailUrl = requestedUrls.find(
      (url) => url.includes('/admin/analytics/works/42') && !url.includes('/chapters'),
    );
    expect(detailUrl).toBeDefined();
    expect(detailUrl).not.toContain('contentType=');

    const chaptersUrl = requestedUrls.find((url) =>
      url.includes('/admin/analytics/works/42/chapters'),
    );
    expect(chaptersUrl).toContain('sort=sortOrder');
    expect(chaptersUrl).toContain('order=asc');

    const chapterTable = screen.getByRole('table', { name: '分章阅读明细' });
    expect(within(chapterTable).getByText('第 1 话 · 初遇雨夜')).toBeTruthy();
    expect(within(chapterTable).getByText('90.0%')).toBeTruthy();
    expect(within(chapterTable).getByText('1')).toBeTruthy();
    expect(within(chapterTable).getByText('2')).toBeTruthy();
  });

  it('小说作品追加第 5 项选段点击指标并在分章表展示选段点击列', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/analytics/works/42/chapters')) {
          return jsonResponse(SAMPLE_CHAPTERS);
        }
        if (url.includes('/admin/analytics/works/42')) {
          return jsonResponse(createSampleWorkDetail('Novel'));
        }
        return jsonResponse({}, 404);
      }),
    );

    renderWorkAnalyticsTab('Novel');

    await screen.findByText('95');
    expect(screen.getAllByText('选段点击').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText('平均活跃停留时长')).toBeNull();

    const chapterTable = screen.getByRole('table', { name: '分章阅读明细' });
    expect(within(chapterTable).getByText('45')).toBeTruthy();
    expect(within(chapterTable).getByText('50')).toBeTruthy();
  });

  it('序号列支持由默认 asc 点切 desc 再回默认 asc，并向后端透传归一化排序与分页参数', async () => {
    const user = userEvent.setup();
    const searchChangeSpy = vi.fn<(patch: Partial<WorkAnalyticsSearch>) => void>();
    const chapterRequests: Array<string> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/analytics/works/42/chapters')) {
          chapterRequests.push(url);
          return jsonResponse({ ...SAMPLE_CHAPTERS, total: 45 });
        }
        if (url.includes('/admin/analytics/works/42')) {
          return jsonResponse(createSampleWorkDetail('Novel'));
        }
        return jsonResponse({}, 404);
      }),
    );

    renderWorkAnalyticsTab(
      'Novel',
      {
        ...EMPTY_SEARCH,
        preset: '7d',
        analyticsPage: 2,
      },
      searchChangeSpy,
    );

    await screen.findByText('1,520');

    const chapterTable = screen.getByRole('table', { name: '分章阅读明细' });

    // 默认 sortOrder asc 首次点击「序号」翻面至 sortOrder desc
    await user.click(within(chapterTable).getByRole('button', { name: '序号' }));
    await waitFor(() => {
      expect(searchChangeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          analyticsSort: 'sortOrder',
          analyticsOrder: 'desc',
          analyticsPage: undefined,
        }),
      );
    });
    expect(
      chapterRequests.some((url) => url.includes('sort=sortOrder') && url.includes('order=desc')),
    ).toBe(true);

    // 再次点击「序号」回到默认 sortOrder asc（清理 URL 参数）
    await user.click(within(chapterTable).getByRole('button', { name: '序号' }));
    await waitFor(() => {
      expect(searchChangeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          analyticsSort: undefined,
          analyticsOrder: undefined,
          analyticsPage: undefined,
        }),
      );
    });

    // 切换日期预设与按完读率排序 + 翻页
    await user.click(screen.getByRole('button', { name: '近 30 天' }));
    expect(searchChangeSpy).toHaveBeenCalledWith({
      preset: '30d',
      start: undefined,
      end: undefined,
      analyticsPage: undefined,
    });

    await user.click(within(chapterTable).getByRole('button', { name: '阅读完成率' }));
    await waitFor(() => {
      expect(searchChangeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          preset: '30d',
          analyticsSort: 'completionRate',
          analyticsOrder: 'desc',
          analyticsPage: undefined,
        }),
      );
    });

    await user.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() => {
      expect(searchChangeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          analyticsPage: 2,
        }),
      );
    });
    expect(
      chapterRequests.some(
        (url) =>
          url.includes('sort=completionRate') &&
          url.includes('order=desc') &&
          url.includes('page=2'),
      ),
    ).toBe(true);
  });

  it('仅携带 analyticsSort 或仅携带 analyticsOrder 的部分 URL 也透传一致的有效排序参数', async () => {
    const chapterRequests: Array<string> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/analytics/works/42/chapters')) {
          chapterRequests.push(url);
          return jsonResponse(SAMPLE_CHAPTERS);
        }
        if (url.includes('/admin/analytics/works/42')) {
          return jsonResponse(createSampleWorkDetail('Manga'));
        }
        return jsonResponse({}, 404);
      }),
    );

    renderWorkAnalyticsTab('Manga', {
      ...EMPTY_SEARCH,
      analyticsOrder: 'desc',
    });

    await screen.findByText('1,520');
    expect(
      chapterRequests.some((url) => url.includes('sort=sortOrder') && url.includes('order=desc')),
    ).toBe(true);
  });

  it('空章节展示温和空态，workDetail 与 workChapters 异常均展示 ErrorState 并支持重试', async () => {
    const user = userEvent.setup();
    let detailAttempt = 0;
    let chaptersAttempt = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/analytics/works/42/chapters')) {
          chaptersAttempt += 1;
          if (chaptersAttempt === 1) {
            return jsonResponse({ message: '分章统计异常' }, 500);
          }
          return jsonResponse({ items: [], total: 0 });
        }
        if (url.includes('/admin/analytics/works/42')) {
          detailAttempt += 1;
          if (detailAttempt === 1) {
            return jsonResponse({ message: '单作统计异常' }, 500);
          }
          return jsonResponse(createSampleWorkDetail('Manga'));
        }
        return jsonResponse({}, 404);
      }),
    );

    renderWorkAnalyticsTab('Manga');

    const retryButtons = await screen.findAllByRole('button', { name: '重试' });
    expect(retryButtons.length).toBe(2);
    for (const button of retryButtons) {
      await user.click(button);
    }

    await screen.findByText('1,520');
    await screen.findByText('该作品暂无章节统计记录');
    expect(detailAttempt).toBe(2);
    expect(chaptersAttempt).toBe(2);
  });
});
