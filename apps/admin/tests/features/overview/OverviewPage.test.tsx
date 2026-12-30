import { toast } from '@heroui/react';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OverviewPage } from '@/features/overview/OverviewPage';
import { queryClient } from '@/lib/query-client';
import { RootNotFound } from '@/routes/__root';
import type {
  AdminFeedbackListOutput,
  AnalyticsHotRankingsOutput,
  AnalyticsOverviewOutput,
  AnalyticsPulseOutput,
  AnalyticsWorksOutput,
} from '@moelian/contracts/admin';

import { renderAdminPage } from '../../router-test-helpers';
import { jsonResponse } from '../auth/auth-test-helpers';
import { resolveRequestUrl } from '../works/works-test-helpers';

const READY_DRAFT_LINK_RE = /待发草稿 5 话（2 部）/;
const CLASSIFICATION_LINK_RE = /读者分类票/;
const ALL_FEEDBACK_LINK_RE = /全部来信/;
const CALENDAR_GRID_NAME_RE = /选择统计日期区间/;
const CALENDAR_PREV_BUTTON_RE = /上一页|Previous/;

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

const SAMPLE_HOT_RANKINGS: AnalyticsHotRankingsOutput = {
  period: 'day',
  updatedAt: '2026-12-29T16:00:00.000Z',
  fallbackToAllTime: true,
  items: [
    {
      rank: 1,
      heatScore: 30_480,
      work: {
        id: 18,
        title: '雨季列车停靠站',
        contentType: 'Manga',
        lengthType: 'Long',
        coverUrl: null,
      },
    },
    {
      rank: 2,
      heatScore: 1850,
      work: {
        id: 24,
        title: '夏末信笺',
        contentType: 'Novel',
        lengthType: 'Short',
        coverUrl: 'https://cdn.moelian.test/novel-24.webp',
      },
    },
  ],
};

const stubDefaultOverviewFetch = (
  overrides?: {
    overview?: AnalyticsOverviewOutput;
    pulse?: AnalyticsPulseOutput;
    works?: AnalyticsWorksOutput;
    hotRankings?: AnalyticsHotRankingsOutput;
    feedbacks?: AdminFeedbackListOutput;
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
      if (url.includes('/admin/analytics/works')) {
        return jsonResponse(overrides?.works ?? SAMPLE_WORKS_RANKING);
      }
      if (url.includes('/admin/analytics/rankings')) {
        return jsonResponse(overrides?.hotRankings ?? SAMPLE_HOT_RANKINGS);
      }
      if (url.includes('/admin/feedbacks')) {
        return jsonResponse(overrides?.feedbacks ?? SAMPLE_FEEDBACKS);
      }
      return jsonResponse({}, 404);
    }),
  );
};

const renderOverviewWithRouter = (initialUrl = '/') =>
  renderAdminPage({
    route: 'overview',
    component: OverviewPage,
    initialUrl,
  });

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

describe('OverviewPage', () => {
  it('渲染 3 项核心阅读指标、待办直达链接、作品排行链接、最新来信与热搜词', async () => {
    stubDefaultOverviewFetch();

    renderOverviewWithRouter();

    await screen.findByText('3,240');
    expect(screen.getByText('12,850')).toBeTruthy();
    expect(screen.getByText('9,640')).toBeTruthy();

    const readyDraftLink = screen.getByRole('link', {
      name: READY_DRAFT_LINK_RE,
    });
    expect(readyDraftLink.getAttribute('href')).toBe('/works?hasReadyDraft=true');
    expect(screen.queryByText(CLASSIFICATION_LINK_RE)).toBeNull();

    const mangaWorkLink = await screen.findByRole('link', { name: '雨季列车停靠站' });
    expect(mangaWorkLink.getAttribute('href')).toBe('/works/18?tab=analytics');

    const novelWorkLink = screen.getByRole('link', { name: '夏末信笺' });
    expect(novelWorkLink.getAttribute('href')).toBe('/works/24?tab=analytics');
    expect(screen.getByText('185')).toBeTruthy();

    expect(screen.getByText('很喜欢新上架的短篇合集，排版很舒服！')).toBeTruthy();
    expect(screen.getByText('2026-12-05 10:15')).toBeTruthy();
    expect(screen.getByText('留有联系方式')).toBeTruthy();
    expect(screen.getByRole('link', { name: ALL_FEEDBACK_LINK_RE }).getAttribute('href')).toBe(
      '/feedback',
    );

    expect(screen.getByText('校园百合')).toBeTruthy();
    expect(screen.getByText('雨季列车')).toBeTruthy();
    expect(screen.getByText('全站时间窗')).toBeTruthy();
  });

  it('可切换至首页热度榜查看综合热度分、全历史兜底标识并切换统计周期', async () => {
    const user = userEvent.setup();
    const requestedUrls: Array<string> = [];
    stubDefaultOverviewFetch(undefined, (url) => {
      requestedUrls.push(url);
    });

    const { router } = renderOverviewWithRouter();

    await screen.findByText('3,240');
    expect(requestedUrls.some((url) => url.includes('/admin/analytics/rankings'))).toBe(false);

    await user.click(screen.getByRole('button', { name: '首页热度榜' }));

    const hotTable = await screen.findByRole('table', { name: '首页热度榜' });
    expect(await within(hotTable).findByText('30,480')).toBeTruthy();
    expect(within(hotTable).getByText('#1')).toBeTruthy();
    expect(within(hotTable).getByText('1,850')).toBeTruthy();
    expect(screen.getByText('全历史兜底')).toBeTruthy();
    expect(router.state.location.search).toMatchObject({ rankingView: 'hot' });

    await user.click(screen.getByRole('button', { name: '周榜' }));
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        rankingView: 'hot',
        hotPeriod: 'week',
      });
    });
    expect(
      requestedUrls.some(
        (url) => url.includes('/admin/analytics/rankings') && url.includes('period=week'),
      ),
    ).toBe(true);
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

  it('无待发布草稿时静默收起待办胶囊条', async () => {
    stubDefaultOverviewFetch({
      overview: SAMPLE_OVERVIEW,
      pulse: { readyDraftChapterCount: 0, worksWithReadyDraftCount: 0 },
      works: { items: [], total: 0 },
      feedbacks: { items: [], total: 0 },
    });

    renderOverviewWithRouter();

    await screen.findByText('3,240');
    expect(screen.queryByTestId('overview-todo-strip')).toBeNull();
    expect(screen.getByText('暂时还没有读者来信')).toBeTruthy();
  });

  it('支持默认三联趋势面板展示、作品排行排序分页、行点击下钻与自定义日期透传', async () => {
    const user = userEvent.setup();
    const requestedUrls: Array<string> = [];

    stubDefaultOverviewFetch({ works: { ...SAMPLE_WORKS_RANKING, total: 24 } }, (url) =>
      requestedUrls.push(url),
    );

    const { router } = renderOverviewWithRouter('/?preset=custom&start=2026-11-01&end=2026-11-15');

    const mangaWorkLink = await screen.findByRole('link', { name: '雨季列车停靠站' });
    expect(mangaWorkLink.getAttribute('href')).toBe(
      '/works/18?tab=analytics&preset=custom&start=2026-11-01&end=2026-11-15',
    );

    expect(screen.getByText('详情访问趋势')).toBeTruthy();
    expect(screen.getByText('章节阅读趋势')).toBeTruthy();
    expect(screen.getByText('章节读完趋势')).toBeTruthy();

    // 点击列头排序与翻页，验证 URL search 参数同步与重新请求
    const rankingTable = screen.getByRole('table', { name: '作品阅读排行' });
    await user.click(within(rankingTable).getByRole('button', { name: '阅读完成率' }));
    await waitFor(() => {
      expect(router.state.location.search).toEqual({
        preset: 'custom',
        start: '2026-11-01',
        end: '2026-11-15',
        sort: 'completionRate',
      });
    });

    await user.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        page: 2,
      });
    });
    expect(
      requestedUrls.some(
        (url) =>
          url.includes('/admin/analytics/works') &&
          url.includes('sort=completionRate') &&
          url.includes('page=2'),
      ),
    ).toBe(true);

    // 点击排行表行直接经 Router 导航至单作分析 Tab 并透传已归一化的日期参数
    await user.click(within(rankingTable).getByText('长篇'));
    await screen.findByTestId('route-stub-work-studio');
    expect(router.state.location.pathname).toBe('/works/18');
    expect(router.state.location.search).toMatchObject({
      tab: 'analytics',
      preset: 'custom',
      start: '2026-11-01',
      end: '2026-11-15',
    });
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

  it('点击自定义自动弹出中文日历，选完区间立即回写 URL；脏 custom URL 后续交互时自动归一回写 7d', async () => {
    const user = userEvent.setup();
    const toastDangerSpy = vi.spyOn(toast, 'danger').mockImplementation(() => '');

    stubDefaultOverviewFetch();

    // 模拟手改倒挂 custom URL：静默回落 7d，随后排序写回时自动清理脏 custom 参数
    const { router } = renderOverviewWithRouter('/?preset=custom&start=2026-12-10&end=2026-12-01');

    await screen.findByText('3,240');
    const rankingTable = screen.getByRole('table', { name: '作品阅读排行' });
    await user.click(within(rankingTable).getByRole('button', { name: '详情访问' }));
    await waitFor(() => {
      expect(router.state.location.search).toEqual({
        sort: 'detailViews',
      });
    });

    await user.click(screen.getByRole('button', { name: '自定义' }));

    const calendarGrid = await screen.findByRole('grid', { name: CALENDAR_GRID_NAME_RE });
    expect(screen.queryByRole('button', { name: '应用' })).toBeNull();

    // 先切换到上一个月，确保 1 日与 5 日一定不晚于站点今天（跨任意运行日期均稳定）
    await user.click(screen.getByRole('button', { name: CALENDAR_PREV_BUTTON_RE }));

    const enabledDayButtons = within(calendarGrid)
      .getAllByRole('button')
      .filter((button) => button.getAttribute('aria-disabled') !== 'true');
    const firstDayButton = enabledDayButtons[0];
    const fifthDayButton = enabledDayButtons[4];
    expect(firstDayButton).toBeTruthy();
    expect(fifthDayButton).toBeTruthy();

    if (firstDayButton !== undefined && fifthDayButton !== undefined) {
      await user.click(firstDayButton);
      await user.click(fifthDayButton);
    }

    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        preset: 'custom',
        sort: 'detailViews',
      });
      expect(typeof router.state.location.search.start).toBe('string');
      expect(typeof router.state.location.search.end).toBe('string');
    });
    expect(toastDangerSpy).not.toHaveBeenCalled();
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
    const brandLink = screen.getByRole('link', { name: 'moelian studio，返回首页' });
    expect(brandLink.getAttribute('href')).toBe('/');
    expect(brandLink.querySelector('img')?.getAttribute('src')).toBe('/favicon-96x96.png');
    expect(screen.getByRole('link', { name: '返回概览' }).getAttribute('href')).toBe('/');
    expect(screen.getByRole('link', { name: '前往书库' }).getAttribute('href')).toBe('/works');
  });
});
