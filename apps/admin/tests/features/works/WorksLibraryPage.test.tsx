import { QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { domLayout, LazyMotion } from 'motion/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DEFAULT_WORKS_SEARCH } from '@/features/works/work-search-params';
import type { WorksListSearch } from '@/features/works/work-search-params';
import { WorksLibraryPageView } from '@/features/works/WorksLibraryPage';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import { useUiStore } from '@/stores/ui.store';
import type { AdminWorkListItem } from '@moelian/contracts/admin';

import { jsonResponse } from '../auth/auth-test-helpers';
import {
  createSampleWorkListItem,
  resolveRequestUrl,
  SAMPLE_WORK_TAGS,
} from './works-test-helpers';

const renderLibraryWithRouter = ({
  initialSearch = DEFAULT_WORKS_SEARCH,
  onOpenStudio = vi.fn<(workId: number) => void>(),
  onSearchSpy = vi.fn<(next: WorksListSearch) => void>(),
}: {
  readonly initialSearch?: WorksListSearch;
  readonly onOpenStudio?: (workId: number) => void;
  readonly onSearchSpy?: (next: WorksListSearch) => void;
} = {}) => {
  const Harness = () => {
    const [search, setSearch] = useState<WorksListSearch>(initialSearch);
    return (
      <WorksLibraryPageView
        search={search}
        onOpenStudio={onOpenStudio}
        onSearchChange={(next) => {
          onSearchSpy(next);
          setSearch(next);
        }}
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

  const worksRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/works',
    component: Harness,
  });

  const workNewRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/works/new',
    component: () => <div>新建作品页</div>,
  });

  const workStudioRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/works/$workId',
    component: () => <div>工作室页</div>,
  });

  const router = createRouter({
    routeTree: rootRoute.addChildren([worksRoute, workNewRoute, workStudioRoute]),
    history: createMemoryHistory({ initialEntries: ['/works'] }),
  });

  return render(<RouterProvider router={router} />);
};

beforeEach(() => {
  queryClient.clear();
  useConfirmStore.getState().reset();
  useUiStore.setState({ worksViewMode: 'gallery' });
});

afterEach(async () => {
  cleanup();
  await queryClient.cancelQueries();
  queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useConfirmStore.getState().reset();
});

describe('WorksLibraryPageView', () => {
  it('支持画廊/紧凑表切换；画廊纯图标链接可触发 Tooltip；紧凑表点击 0 话禁用上架按钮不穿透触发行跳转', async () => {
    const user = userEvent.setup();
    const onOpenStudio = vi.fn<(workId: number) => void>();

    const works: ReadonlyArray<AdminWorkListItem> = [
      createSampleWorkListItem({
        id: 11,
        title: '零话草稿漫',
        status: 'Draft',
        publishedChapterCount: 0,
        totalChapterCount: 0,
        readyDraftChapterCount: 0,
        tags: [
          { id: 10, name: 'HE', kind: 'Ending' },
          { id: 1, name: '校园', kind: 'Genre' },
          { id: 2, name: '音乐社团', kind: 'Genre' },
          { id: 3, name: '治愈', kind: 'Genre' },
        ],
      }),
      createSampleWorkListItem({
        id: 12,
        title: '已上架小说',
        contentType: 'Novel',
        status: 'Published',
        publishedChapterCount: 2,
        totalChapterCount: 2,
      }),
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/tags/all')) {
          return jsonResponse(SAMPLE_WORK_TAGS);
        }
        if (url.includes('/admin/works')) {
          return jsonResponse({ items: works, total: works.length, page: 1, limit: 24 });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderLibraryWithRouter({ onOpenStudio });

    await screen.findByText('零话草稿漫');
    expect(screen.getByTestId('works-gallery-grid')).toBeTruthy();

    const studioLink = screen.getByRole('link', { name: '进入《已上架小说》工作室' });
    const studioTrigger = studioLink.closest('[data-slot="tooltip-trigger"]');
    expect(studioTrigger).not.toBeNull();
    if (studioTrigger instanceof HTMLElement) {
      fireEvent.pointerMove(document.body, { pointerType: 'mouse' });
      fireEvent.pointerEnter(studioTrigger, { pointerType: 'mouse' });
    }
    await screen.findByText('进工作室');

    const mainSiteLink = screen.getByRole('link', { name: '前往主站查看《已上架小说》' });
    expect(mainSiteLink.closest('[data-slot="tooltip-trigger"]')).not.toBeNull();

    await user.click(screen.getByRole('tab', { name: '紧凑表' }));
    await screen.findByTestId('works-compact-table');
    expect(useUiStore.getState().worksViewMode).toBe('table');

    expect(screen.getByText('+1')).toBeTruthy();

    const disabledPublishButton = screen.getByRole('button', { name: '上架' });
    expect(disabledPublishButton).toHaveProperty('disabled', true);
    const publishTrigger = disabledPublishButton.closest('[data-slot="tooltip-trigger"]');
    expect(publishTrigger).not.toBeNull();
    if (publishTrigger instanceof HTMLElement) {
      await user.click(publishTrigger);
    }
    expect(onOpenStudio).not.toHaveBeenCalled();

    await user.click(screen.getByText('0/0'));
    expect(onOpenStudio).toHaveBeenCalledWith(11);
    await user.click(screen.getByText('已上架小说'));
    await screen.findByText('工作室页');
  });

  it('页码越界（total > 0 且当前页为空）时展示「当前页没有作品」并提供回到第 1 页', async () => {
    const user = userEvent.setup();
    const onSearchSpy = vi.fn<(next: WorksListSearch) => void>();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/tags/all')) {
          return jsonResponse(SAMPLE_WORK_TAGS);
        }
        if (url.includes('/admin/works')) {
          return jsonResponse({ items: [], total: 5, page: 99, limit: 24 });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderLibraryWithRouter({
      initialSearch: { ...DEFAULT_WORKS_SEARCH, page: 99 },
      onSearchSpy,
    });

    await screen.findByText('当前页没有作品');
    expect(screen.queryByText('藏书室还没有作品')).toBeNull();

    await user.click(screen.getByRole('button', { name: '回到第 1 页' }));
    expect(onSearchSpy).toHaveBeenCalledWith(expect.objectContaining({ page: undefined }));
  });

  it('删除第 2 页最后一条作品后自动回退到第 1 页', async () => {
    const user = userEvent.setup();
    const onSearchSpy = vi.fn<(next: WorksListSearch) => void>();
    const soleWorkOnPage2 = createSampleWorkListItem({
      id: 40,
      title: '末页独苗',
      status: 'Draft',
      publishedChapterCount: 0,
      totalChapterCount: 0,
    });
    let deleted = false;

    useUiStore.setState({ worksViewMode: 'table' });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = resolveRequestUrl(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/admin/tags/all')) {
          return jsonResponse(SAMPLE_WORK_TAGS);
        }
        if (url.includes('/admin/works/40') && method === 'DELETE') {
          deleted = true;
          return new Response(null, { status: 204 });
        }
        if (url.includes('/admin/works')) {
          return jsonResponse({
            items: deleted ? [] : [soleWorkOnPage2],
            total: deleted ? 24 : 25,
            page: 2,
            limit: 24,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderLibraryWithRouter({
      initialSearch: { ...DEFAULT_WORKS_SEARCH, page: 2 },
      onSearchSpy,
    });

    await screen.findByText('末页独苗');
    await user.click(screen.getByRole('button', { name: '《末页独苗》更多操作' }));
    await user.click(await screen.findByRole('menuitem', { name: '删除作品' }));
    await screen.findByText('确认删除');
    await user.click(screen.getByRole('button', { name: '确认删除' }));

    await waitFor(() => {
      expect(onSearchSpy).toHaveBeenCalledWith(expect.objectContaining({ page: undefined }));
    });
  });
});
