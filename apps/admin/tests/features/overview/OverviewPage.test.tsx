import { toast } from '@heroui/react';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OverviewPageView } from '@/features/overview/OverviewPage';
import { OverviewSearchSchema } from '@/features/overview/search';
import type { OverviewSearch } from '@/features/overview/search';
import type { WorkStudioSearch } from '@/features/works/work-search-params';
import { queryClient } from '@/lib/query-client';
import { RootNotFound } from '@/routes/__root';
import type {
  AdminFeedbackListOutput,
  AnalyticsOverviewOutput,
  AnalyticsPulseOutput,
  AnalyticsWorksOutput,
} from '@moelian/contracts/admin';

import { jsonResponse } from '../auth/auth-test-helpers';
import { resolveRequestUrl } from '../works/works-test-helpers';

const READY_STAGING_LINK_RE = /当前有 3 话待整理暂存稿/;
const READY_DRAFT_LINK_RE = /当前有 5 话已就绪待发布草稿（2 部作品）/;
const CLASSIFICATION_LINK_RE = /近期新增 14 条读者分类票/;
const ALL_FEEDBACK_LINK_RE = /全部来信/;

const SAMPLE_OVERVIEW: AnalyticsOverviewOutput = {
  overview: {
    detailViews: 3_240,
    chapterViews: 12_850,
    completions: 9_640,
    attempts: 12_000,
    completedAttempts: 9_600,
    completionRate: 0.8,
    shareClicks: 420,
    quoteClicks: 185,
    averageStayMs: 125_400,
  },
  trend: [
    {
      date: '2026-12-04',
      detailViews: 1_200,
      chapterViews: 4_800,
      completions: 3_600,
      attempts: 4_500,
      completedAttempts: 3_600,
      completionRate: 0.8,
      shareClicks: 140,
      quoteClicks: 60,
      averageStayMs: 118_000,
    },
    {
      date: '2026-12-05',
      detailViews: 2_040,
      chapterViews: 8_050,
      completions: 6_040,
      attempts: 7_500,
      completedAttempts: 6_000,
      completionRate: 0.8,
      shareClicks: 280,
      quoteClicks: 125,
      averageStayMs: 132_000,
    },
  ],
  hotKeywords: [
    { keyword: '校园百合', count: 148 },
    { keyword: '雨季列车', count: 96 },
  ],
  classificationCount: 14,
};

const SAMPLE_PULSE: AnalyticsPulseOutput = {
  readyDraftChapterCount: 5,
  worksWithReadyDraftCount: 2,
};

const SAMPLE_WORKS_RANKING: AnalyticsWorksOutput = {
  items: [
    {
      id: 18,
      title: '雨季列车停靠站',
      contentType: 'Manga',
      lengthType: 'Long',
      coverUrl: null,
      detailViews: 2_100,
      chapterViews: 8_400,
      completions: 6_720,
      attempts: 8_000,
      completedAttempts: 6_400,
      completionRate: 0.8,
      shareClicks: 210,
      quoteClicks: 0,
    },
    {
      id: 24,
      title: '夏末信笺',
      contentType: 'Novel',
      lengthType: 'Short',
      coverUrl: 'https://cdn.moelian.test/novel-24.webp',
      detailViews: 1_140,
      chapterViews: 4_450,
      completions: 2_920,
      attempts: 4_000,
      completedAttempts: 3_200,
      completionRate: 0.8,
      shareClicks: 210,
      quoteClicks: 185,
    },
  ],
  total: 2,
};

const SAMPLE_FEEDBACKS: AdminFeedbackListOutput = {
  items: [
    {
      id: 301,
      content: '很喜欢新上架的短篇合集，排版很舒服！',
      contact: 'reader@moelian.test',
      createdAt: '2026-12-05T02:15:00.000Z',
    },
    {
      id: 300,
      content: '希望能增加更多日常向作品。',
      contact: null,
      createdAt: '2026-12-04T18:30:00.000Z',
    },
  ],
  total: 2,
};

const stubDefaultOverviewFetch = (
  overrides?: {
    readonly overview?: AnalyticsOverviewOutput;
    readonly pulse?: AnalyticsPulseOutput;
    readonly works?: AnalyticsWorksOutput;
    readonly feedbacks?: AdminFeedbackListOutput;
    readonly stagingTotal?: number;
  },
  onRequest?: (url: string) => void,
) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = resolveRequestUrl(input);
      onRequest?.(url);
      if (url.includes('/admin/analytics/overview')) {
        return jsonResponse(overrides?.overview ?? SAMPLE_OVERVIEW);
      }
      if (url.includes('/admin/analytics/pulse')) {
        return jsonResponse(overrides?.pulse ?? SAMPLE_PULSE);
      }
      if (url.includes('/admin/staging-units')) {
        return jsonResponse({ items: [], total: overrides?.stagingTotal ?? 0 });
      }
      if (url.includes('/admin/analytics/works')) {
        return jsonResponse(overrides?.works ?? SAMPLE_WORKS_RANKING);
      }
      if (url.includes('/admin/feedbacks')) {
        return jsonResponse(overrides?.feedbacks ?? SAMPLE_FEEDBACKS);
      }
      return jsonResponse({}, 404);
    }),
  );
};

const renderOverviewWithRouter = (
  initialSearch: OverviewSearch = OverviewSearchSchema.parse({}),
  options?: {
    readonly onSearchChange?: (next: OverviewSearch) => void;
    readonly onOpenWork?: (workId: number, linkSearch: WorkStudioSearch) => void;
  },
) => {
  const OverviewHarness = () => {
    const [search, setSearch] = useState<OverviewSearch>(initialSearch);
    return (
      <OverviewPageView
        search={search}
        onOpenWork={options?.onOpenWork}
        onSearchChange={(next) => {
          options?.onSearchChange?.(next);
          setSearch(next);
        }}
      />
    );
  };

  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <Outlet />
      </QueryClientProvider>
    ),
  });

  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: OverviewHarness,
  });

  const stagingRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/staging',
    component: () => <div>收稿整理台</div>,
  });

  const worksRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/works',
    component: () => <div>书库页</div>,
  });

  const workStudioRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/works/$workId',
    component: () => <div>单作工作室</div>,
  });

  const feedbackRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/feedback',
    component: () => <div>读者来信页</div>,
  });

  const router = createRouter({
    routeTree: rootRoute.addChildren([
      indexRoute,
      stagingRoute,
      worksRoute,
      workStudioRoute,
      feedbackRoute,
    ]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });

  return render(<RouterProvider router={router} />);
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

describe('OverviewPageView', () => {
  it('渲染 4 项温和指标、全站口径标注、待办直达链接、作品排行链接、最新来信与热搜词', async () => {
    stubDefaultOverviewFetch();

    renderOverviewWithRouter();

    await screen.findByText('3,240');
    expect(screen.getByText('12,850')).toBeTruthy();
    expect(screen.getByText('9,640')).toBeTruthy();
    expect(screen.getByText('2min5s')).toBeTruthy();
    expect(screen.getByText('全站口径')).toBeTruthy();

    const readyDraftLink = screen.getByRole('link', {
      name: READY_DRAFT_LINK_RE,
    });
    expect(readyDraftLink.getAttribute('href')).toBe('/works?hasReadyDraft=true');

    const classificationLink = screen.getByRole('link', {
      name: CLASSIFICATION_LINK_RE,
    });
    expect(classificationLink.getAttribute('href')).toBe('/works?hasClassification=true');

    const mangaWorkLink = await screen.findByRole('link', { name: '雨季列车停靠站' });
    expect(mangaWorkLink.getAttribute('href')).toBe('/works/18?tab=analytics&preset=7d');

    const novelWorkLink = screen.getByRole('link', { name: '夏末信笺' });
    expect(novelWorkLink.getAttribute('href')).toBe('/works/24?tab=analytics&preset=7d');
    expect(screen.getByText('185')).toBeTruthy();

    expect(screen.getByText('很喜欢新上架的短篇合集，排版很舒服！')).toBeTruthy();
    expect(screen.getByText('2026-12-05 10:15')).toBeTruthy();
    expect(screen.getByText('留有联系方式')).toBeTruthy();
    expect(screen.getByRole('link', { name: ALL_FEEDBACK_LINK_RE }).getAttribute('href')).toBe(
      '/feedback?page=1',
    );

    expect(screen.getByText('校园百合')).toBeTruthy();
    expect(screen.getByText('雨季列车')).toBeTruthy();
    expect(screen.getByText('全站时间窗')).toBeTruthy();
  });

  it('在概览「最新读者来信」点击任意来信可打开详情弹窗阅读完整内容并切换上下封', async () => {
    const user = userEvent.setup();
    stubDefaultOverviewFetch();

    renderOverviewWithRouter();
    await screen.findByText('很喜欢新上架的短篇合集，排版很舒服！');

    await user.click(screen.getByRole('button', { name: '查看第 301 条读者来信详情' }));
    const dialog = await screen.findByTestId('feedback-detail-dialog');
    const dialogQueries = within(dialog);
    expect(dialogQueries.getByText('#301')).toBeTruthy();
    expect(dialogQueries.getByText('reader@moelian.test')).toBeTruthy();
    expect(dialogQueries.getByText('最新第 1 / 2 封')).toBeTruthy();

    await user.click(dialogQueries.getByRole('button', { name: '下一封来信' }));
    expect(dialogQueries.getByText('#300')).toBeTruthy();
    expect(dialogQueries.getByText('最新第 2 / 2 封')).toBeTruthy();

    await user.click(dialogQueries.getByRole('button', { name: '关闭' }));
    await waitFor(() => {
      expect(screen.queryByTestId('feedback-detail-dialog')).toBeNull();
    });
  });

  it('待整理暂存计数大于 0 时渲染第 3 枚待办轻胶囊并点击直达 /staging', async () => {
    const user = userEvent.setup();
    stubDefaultOverviewFetch({
      overview: { ...SAMPLE_OVERVIEW, classificationCount: 0 },
      pulse: { readyDraftChapterCount: 0, worksWithReadyDraftCount: 0 },
      stagingTotal: 3,
    });

    renderOverviewWithRouter();

    const stagingTodoLink = await screen.findByTestId('overview-staging-todo-link');
    expect(stagingTodoLink.textContent).toMatch(READY_STAGING_LINK_RE);
    expect(stagingTodoLink.getAttribute('href')).toBe('/staging');

    await user.click(stagingTodoLink);
    await screen.findByText('收稿整理台');
  });

  it('无待发布草稿且无读者分类票时静默收起待办胶囊条', async () => {
    stubDefaultOverviewFetch({
      overview: { ...SAMPLE_OVERVIEW, classificationCount: 0 },
      pulse: { readyDraftChapterCount: 0, worksWithReadyDraftCount: 0 },
      works: { items: [], total: 0 },
      feedbacks: { items: [], total: 0 },
    });

    renderOverviewWithRouter();

    await screen.findByText('3,240');
    expect(screen.queryByTestId('overview-todo-strip')).toBeNull();
    expect(screen.getByText('暂时还没有读者来信')).toBeTruthy();
  });

  it('支持默认四联趋势面板展示、作品排行排序分页、行点击下钻与自定义日期透传', async () => {
    const user = userEvent.setup();
    const searchChangeSpy = vi.fn<(next: OverviewSearch) => void>();
    const openWorkSpy = vi.fn<(workId: number, linkSearch: WorkStudioSearch) => void>();
    const requestedUrls: Array<string> = [];

    stubDefaultOverviewFetch({ works: { ...SAMPLE_WORKS_RANKING, total: 24 } }, (url) =>
      requestedUrls.push(url),
    );

    renderOverviewWithRouter(
      OverviewSearchSchema.parse({
        preset: 'custom',
        start: '2026-11-01',
        end: '2026-11-15',
      }),
      {
        onSearchChange: searchChangeSpy,
        onOpenWork: openWorkSpy,
      },
    );

    const mangaWorkLink = await screen.findByRole('link', { name: '雨季列车停靠站' });
    expect(mangaWorkLink.getAttribute('href')).toBe(
      '/works/18?tab=analytics&preset=custom&start=2026-11-01&end=2026-11-15',
    );

    expect(screen.getByText('详情访问趋势')).toBeTruthy();
    expect(screen.getByText('章节阅读趋势')).toBeTruthy();
    expect(screen.getByText('章节读完趋势')).toBeTruthy();
    expect(screen.getByText('平均活跃停留')).toBeTruthy();

    // 点击排行表行触发 onOpenWork 并携带已归一化的 linkSearch
    const rankingTable = screen.getByRole('table', { name: '作品阅读排行' });
    await user.click(within(rankingTable).getByText('长篇'));
    expect(openWorkSpy).toHaveBeenCalledWith(
      18,
      expect.objectContaining({
        tab: 'analytics',
        preset: 'custom',
        start: '2026-11-01',
        end: '2026-11-15',
      }),
    );

    // 点击列头排序与翻页
    await user.click(within(rankingTable).getByRole('button', { name: '阅读完成率' }));
    await waitFor(() => {
      expect(searchChangeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          preset: 'custom',
          start: '2026-11-01',
          end: '2026-11-15',
          sort: 'completionRate',
          order: 'desc',
          page: undefined,
        }),
      );
    });

    await user.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() => {
      expect(searchChangeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          page: 2,
        }),
      );
    });
    expect(
      requestedUrls.some(
        (url) =>
          url.includes('/admin/analytics/works') &&
          url.includes('sort=completionRate') &&
          url.includes('page=2'),
      ),
    ).toBe(true);
  });

  it('overview 接口异常时展示单一 ErrorState 并支持重试，pulse 异常展示可重试提示胶囊', async () => {
    const user = userEvent.setup();
    let overviewAttempt = 0;
    let pulseAttempt = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/analytics/overview')) {
          overviewAttempt += 1;
          if (overviewAttempt === 1) {
            return jsonResponse({ message: '统计服务暂时不可用' }, 500);
          }
          return jsonResponse(SAMPLE_OVERVIEW);
        }
        if (url.includes('/admin/analytics/pulse')) {
          pulseAttempt += 1;
          if (pulseAttempt === 1) {
            return jsonResponse({ message: '待办统计暂不可用' }, 500);
          }
          return jsonResponse(SAMPLE_PULSE);
        }
        if (url.includes('/admin/staging-units')) {
          return jsonResponse({ items: [], total: 0 });
        }
        if (url.includes('/admin/analytics/works')) {
          return jsonResponse(SAMPLE_WORKS_RANKING);
        }
        if (url.includes('/admin/feedbacks')) {
          return jsonResponse(SAMPLE_FEEDBACKS);
        }
        return jsonResponse({}, 404);
      }),
    );

    renderOverviewWithRouter();

    const retryButton = await screen.findByRole('button', { name: '重试' });
    const pulseRetryButton = await screen.findByRole('button', { name: '待发草稿计数加载失败' });

    await user.click(retryButton);
    await user.click(pulseRetryButton);

    await screen.findByText('3,240');
    await screen.findByRole('link', { name: READY_DRAFT_LINK_RE });
    expect(overviewAttempt).toBe(2);
    expect(pulseAttempt).toBe(2);
  });

  it('自定义日期非法时弹出 danger 提示且不污染 URL，脏 custom URL 后续交互时自动归一回写 7d', async () => {
    const user = userEvent.setup();
    const toastDangerSpy = vi.spyOn(toast, 'danger').mockImplementation(() => '');
    const searchChangeSpy = vi.fn<(next: OverviewSearch) => void>();

    stubDefaultOverviewFetch();

    // 模拟手改倒挂 custom URL：静默回落 7d，随后排序写回时自动清理脏 custom 参数
    renderOverviewWithRouter(
      OverviewSearchSchema.parse({
        preset: 'custom',
        start: '2026-12-10',
        end: '2026-12-01',
      }),
      { onSearchChange: searchChangeSpy },
    );

    await screen.findByText('3,240');
    const rankingTable = screen.getByRole('table', { name: '作品阅读排行' });
    await user.click(within(rankingTable).getByRole('button', { name: '详情访问' }));
    await waitFor(() => {
      expect(searchChangeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          preset: '7d',
          start: undefined,
          end: undefined,
          sort: 'detailViews',
          order: 'desc',
        }),
      );
    });

    searchChangeSpy.mockClear();
    await user.click(screen.getByRole('button', { name: '自定义' }));

    const startInput = screen.getByLabelText('开始日期');
    const endInput = screen.getByLabelText('结束日期');

    fireEvent.change(startInput, { target: { value: '2026-12-10' } });
    fireEvent.change(endInput, { target: { value: '2026-12-01' } });
    await user.click(screen.getByRole('button', { name: '应用' }));

    expect(toastDangerSpy).toHaveBeenCalledWith('开始日期不能晚于结束日期');
    expect(searchChangeSpy).not.toHaveBeenCalled();

    fireEvent.change(startInput, { target: { value: '2026-11-01' } });
    fireEvent.change(endInput, { target: { value: '2026-11-15' } });
    await user.click(screen.getByRole('button', { name: '应用' }));

    await waitFor(() => {
      expect(searchChangeSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          preset: 'custom',
          start: '2026-11-01',
          end: '2026-11-15',
          page: undefined,
        }),
      );
    });
  });

  it('RootNotFound 展示正式 404 引导并提供返回概览与前往书库双入口', async () => {
    const rootRoute = createRootRoute({
      component: () => <Outlet />,
      notFoundComponent: RootNotFound,
    });
    const indexRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: '/',
      component: () => <div>概览</div>,
    });
    const worksRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: '/works',
      component: () => <div>书库</div>,
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([indexRoute, worksRoute]),
      defaultNotFoundComponent: RootNotFound,
      history: createMemoryHistory({ initialEntries: ['/unknown-studio-route'] }),
    });

    render(<RouterProvider router={router} />);

    await screen.findByText('页面不存在或已被移除');
    expect(screen.getByRole('link', { name: '返回概览' }).getAttribute('href')).toBe('/');
    expect(screen.getByRole('link', { name: '前往书库' }).getAttribute('href')).toBe('/works');
  });
});
