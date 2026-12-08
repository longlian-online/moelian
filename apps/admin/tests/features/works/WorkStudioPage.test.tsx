import { QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { domLayout, LazyMotion } from 'motion/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DEFAULT_WORK_STUDIO_SEARCH } from '@/features/works/work-search-params';
import type { WorkStudioSearch } from '@/features/works/work-search-params';
import { WorkStudioPageView } from '@/features/works/WorkStudioPage';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';

import { jsonResponse, orpcErrorResponse } from '../auth/auth-test-helpers';
import { createSampleWorkDetail, resolveRequestUrl, SAMPLE_WORK_TAGS } from './works-test-helpers';

const CHAPTERS_TAB_RE = /章节/;
const INFO_TAB_RE = /资料与标签/;
const ANALYTICS_TAB_RE = /阅读数据/;

const renderStudioWithRouter = (
  rawWorkId: string,
  initialSearch: WorkStudioSearch = DEFAULT_WORK_STUDIO_SEARCH,
) => {
  const StudioHarness = () => {
    const [search, setSearch] = useState<WorkStudioSearch>(initialSearch);
    return (
      <WorkStudioPageView
        rawWorkId={rawWorkId}
        search={search}
        onDeleted={vi.fn<() => void>()}
        onSearchChange={setSearch}
      />
    );
  };

  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <LazyMotion features={domLayout} strict>
          <Outlet />
          <ConfirmDialog />
        </LazyMotion>
      </QueryClientProvider>
    ),
  });

  const worksIndexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/works',
    component: () => <div>书库页</div>,
  });

  const studioRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/works/$workId',
    component: StudioHarness,
  });

  const stagingRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/staging',
    component: () => <div>收稿整理台</div>,
  });

  const router = createRouter({
    routeTree: rootRoute.addChildren([worksIndexRoute, studioRoute, stagingRoute]),
    history: createMemoryHistory({ initialEntries: [`/works/${rawWorkId}`] }),
  });

  return render(<RouterProvider router={router} />);
};

beforeEach(() => {
  queryClient.clear();
  useConfirmStore.getState().reset();
  vi.stubGlobal('ResizeObserver', undefined);
});

afterEach(async () => {
  cleanup();
  await queryClient.cancelQueries();
  queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useConfirmStore.getState().reset();
});

describe('WorkStudioPageView', () => {
  it('非法 workId 直接展示「作品编号无效」，且绝不发起任何作品查询请求', async () => {
    const fetchSpy = vi.fn<() => Promise<Response>>(async () => jsonResponse({}, 404));
    vi.stubGlobal('fetch', fetchSpy);

    renderStudioWithRouter('abc');

    await screen.findByText('作品编号无效');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('404 NOT_FOUND 展示「未找到该作品」与返回书库入口', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (resolveRequestUrl(input).includes('/admin/works/999')) {
          return orpcErrorResponse('NOT_FOUND');
        }
        return jsonResponse({}, 404);
      }),
    );

    renderStudioWithRouter('999');

    await screen.findByText('未找到该作品');
    expect(screen.getByRole('link', { name: '返回书库' })).toBeTruthy();
  });

  it('非 404 异常展示 ErrorState 并支持重试，加载成功后可在 4 个 Tab 之间正常切换', async () => {
    const user = userEvent.setup();
    let getAttempt = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/tags/all')) {
          return jsonResponse(SAMPLE_WORK_TAGS);
        }
        if (url.includes('/admin/analytics/works/28/chapters')) {
          return jsonResponse({ items: [], total: 0 });
        }
        if (url.includes('/admin/analytics/works/28')) {
          return jsonResponse({
            work: {
              id: 28,
              title: '工作室测试作品',
              contentType: 'Manga',
              lengthType: 'Long',
              detailViews: 320,
              chapterViews: 1_280,
              completions: 960,
              attempts: 1_200,
              completedAttempts: 960,
              completionRate: 0.8,
              shareClicks: 42,
              quoteClicks: 0,
            },
            trend: [],
          });
        }
        if (url.includes('/admin/staging-units')) {
          return jsonResponse({ items: [], total: 0 });
        }
        if (url.includes('/admin/works/28/chapters')) {
          return jsonResponse({ items: [], total: 0 });
        }
        if (url.includes('/admin/works/28')) {
          getAttempt += 1;
          if (getAttempt === 1) {
            return jsonResponse({ message: '暂时不可用' }, 500);
          }
          return jsonResponse(createSampleWorkDetail({ id: 28, title: '工作室测试作品' }));
        }
        return jsonResponse({}, 404);
      }),
    );

    renderStudioWithRouter('28');

    await screen.findByRole('button', { name: '重试' });
    await user.click(screen.getByRole('button', { name: '重试' }));

    await screen.findByText('工作室测试作品');
    expect(screen.getByRole('tab', { name: CHAPTERS_TAB_RE }).getAttribute('aria-selected')).toBe(
      'true',
    );

    await user.click(screen.getByRole('tab', { name: INFO_TAB_RE }));
    await screen.findByText('危险操作 · 删除作品');
    expect(screen.getByRole('tab', { name: INFO_TAB_RE }).getAttribute('aria-selected')).toBe(
      'true',
    );

    await user.click(screen.getByRole('tab', { name: ANALYTICS_TAB_RE }));
    await screen.findByText('分章阅读明细');
    expect(screen.getByText('1,280')).toBeTruthy();
  });
});
