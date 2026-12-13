import { QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import { WorkInfoTab } from '@/features/works/WorkInfoTab';
import { orpc } from '@/lib/orpc/client';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import type { AdminWorkDetail } from '@moelian/contracts/admin';
import { APP_ERRORS } from '@moelian/contracts/errors';

import { jsonResponse, orpcErrorResponse } from '../auth/auth-test-helpers';
import { createSampleWorkDetail, resolveRequestUrl, SAMPLE_WORK_TAGS } from './works-test-helpers';

const TITLE_LABEL_RE = /书名/;
const TAGS_TOGGLE_RE = /作品标签/;

const renderInfoTabWithRouter = ({
  initialWork,
  onDeleted = vi.fn<() => void>(),
  onNavigateChapters = vi.fn<() => void>(),
}: {
  initialWork: AdminWorkDetail;
  onDeleted?: () => void;
  onNavigateChapters?: () => void;
}) => {
  let setWorkExternal: ((next: AdminWorkDetail) => void) | null = null;

  const InfoHost = () => {
    const [work, setWork] = useState<AdminWorkDetail>(initialWork);
    setWorkExternal = setWork;
    return (
      <div>
        <WorkInfoTab work={work} onDeleted={onDeleted} onNavigateChapters={onNavigateChapters} />
        <button type="button" onClick={() => void router.navigate({ to: '/works' })}>
          返回书库测试按钮
        </button>
      </div>
    );
  };

  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={queryClient}>
        <Outlet />
        <ConfirmDialog />
      </QueryClientProvider>
    ),
  });

  const worksIndexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/works',
    component: () => <div data-testid="works-list-dest">书库列表</div>,
  });

  const infoRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/works/$workId',
    component: InfoHost,
  });

  const router = createRouter({
    routeTree: rootRoute.addChildren([worksIndexRoute, infoRoute]),
    history: createMemoryHistory({ initialEntries: [`/works/${initialWork.id}`] }),
  });

  render(<RouterProvider router={router} />);

  return {
    router,
    updateWorkProp: (next: AdminWorkDetail) => {
      setWorkExternal?.(next);
    },
  };
};

beforeEach(() => {
  queryClient.clear();
  useConfirmStore.getState().reset();
});

afterEach(async () => {
  cleanup();
  await queryClient.cancelQueries();
  queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useConfirmStore.getState().reset();
});

describe('WorkInfoTab', () => {
  it('脏草稿状态下 updatedAt 变更不丢草稿；干净态收到新 tags 自动同步；遇 WORK_CONTENT_TYPE_LOCKED 自动复位类型', async () => {
    const user = userEvent.setup();
    const putBodies: Array<unknown> = [];
    let attempt = 0;

    const initialWork = createSampleWorkDetail({
      id: 28,
      title: '原书名',
      contentType: 'Manga',
      totalChapterCount: 0,
      publishedChapterCount: 0,
      tags: [{ id: 1, name: '校园', kind: 'Genre' }],
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = resolveRequestUrl(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/admin/tags/all') && method === 'GET') {
          return jsonResponse(SAMPLE_WORK_TAGS);
        }
        if (url.includes('/admin/works/28') && method === 'PUT') {
          attempt += 1;
          putBodies.push(typeof init?.body === 'string' ? JSON.parse(init.body) : undefined);
          if (attempt === 1) {
            return orpcErrorResponse('WORK_CONTENT_TYPE_LOCKED');
          }
          return new Response(null, { status: 204 });
        }
        return jsonResponse({}, 404);
      }),
    );

    const { updateWorkProp } = renderInfoTabWithRouter({ initialWork });

    const titleInput = await screen.findByLabelText(TITLE_LABEL_RE);
    await user.click(screen.getByRole('button', { name: TAGS_TOGGLE_RE }));
    await screen.findByRole('button', { name: 'OE' });

    updateWorkProp({
      ...initialWork,
      tags: [
        { id: 1, name: '校园', kind: 'Genre' },
        { id: 11, name: 'OE', kind: 'Ending' },
      ],
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'OE' }).getAttribute('aria-pressed')).toBe('true');
    });

    await user.clear(titleInput);
    await user.type(titleInput, '编辑中草稿');
    updateWorkProp({
      ...initialWork,
      status: 'Published',
      updatedAt: '2026-12-06T00:00:00.000Z',
      tags: [
        { id: 1, name: '校园', kind: 'Genre' },
        { id: 11, name: 'OE', kind: 'Ending' },
      ],
    });
    expect(screen.getByLabelText(TITLE_LABEL_RE)).toHaveProperty('value', '编辑中草稿');

    await user.click(screen.getByRole('radio', { name: '小说' }));
    await user.click(screen.getByRole('button', { name: '保存修改' }));
    await screen.findByText(APP_ERRORS.WORK_CONTENT_TYPE_LOCKED.message);
    await waitFor(() => {
      expect(screen.getByRole('radio', { name: '漫画' })).toHaveProperty('checked', true);
    });

    await user.click(screen.getByRole('button', { name: '保存修改' }));
    await waitFor(() => {
      expect(putBodies).toHaveLength(2);
    });
    expect(putBodies[1]).toMatchObject({
      title: '编辑中草稿',
      contentType: 'Manga',
      tagIds: [1, 11],
    });
  });

  it('无章节作品确认删除后移除单作详情缓存不触发 404 重拉，并放行离开回调', async () => {
    const user = userEvent.setup();
    const onDeleted = vi.fn<() => void>();
    const detailGetUrls: Array<string> = [];

    const deletableWork = createSampleWorkDetail({
      id: 35,
      title: '可删除草稿',
      totalChapterCount: 0,
      publishedChapterCount: 0,
    });

    const workGetQueryKey = orpc.admin.works.get.queryKey({ input: { params: { id: 35 } } });
    queryClient.setQueryData(workGetQueryKey, deletableWork);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = resolveRequestUrl(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/admin/tags/all') && method === 'GET') {
          return jsonResponse(SAMPLE_WORK_TAGS);
        }
        if (url.includes('/admin/works/35') && method === 'GET') {
          detailGetUrls.push(url);
          return orpcErrorResponse('NOT_FOUND');
        }
        if (url.includes('/admin/works/35') && method === 'DELETE') {
          return new Response(null, { status: 204 });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderInfoTabWithRouter({ initialWork: deletableWork, onDeleted });

    const titleInput = await screen.findByLabelText(TITLE_LABEL_RE);
    await user.type(titleInput, '脏修改');

    await user.click(screen.getByRole('button', { name: '删除作品' }));
    await screen.findByText('确认删除');
    await user.click(screen.getByRole('button', { name: '确认删除' }));

    await waitFor(() => {
      expect(onDeleted).toHaveBeenCalledTimes(1);
    });
    expect(queryClient.getQueryData(workGetQueryKey)).toBeUndefined();
    expect(detailGetUrls).toHaveLength(0);
  });
});
