import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WorksLibraryPage } from '@/features/works/WorksLibraryPage';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import { useUiStore } from '@/stores/ui.store';
import type { AdminWorkListItem } from '@moelian/contracts/admin';

import { renderAdminPage } from '../../router-test-helpers';
import { jsonResponse } from '../auth/auth-test-helpers';
import {
  createSampleWorkListItem,
  resolveRequestUrl,
  SAMPLE_WORK_TAGS,
} from './works-test-helpers';

const renderLibraryWithRouter = (initialUrl = '/works') =>
  renderAdminPage({
    route: 'works',
    component: WorksLibraryPage,
    initialUrl,
  });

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

describe('WorksLibraryPage', () => {
  it('支持画廊/紧凑表切换；画廊纯图标链接可触发 Tooltip；紧凑表点击 0 话禁用上架按钮不穿透触发行跳转', async () => {
    const user = userEvent.setup();

    const works: Array<AdminWorkListItem> = [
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

    const { router } = renderLibraryWithRouter();

    await screen.findByText('零话草稿漫');
    expect(screen.getByTestId('works-gallery-grid')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '有读者投票' })).toBeNull();

    expect(screen.queryByRole('link', { name: '进入《已上架小说》工作室' })).toBeNull();

    const mainSiteLink = screen.getByRole('link', { name: '前往主站查看《已上架小说》' });
    const mainSiteTrigger = mainSiteLink.closest('[data-slot="tooltip-trigger"]');
    expect(mainSiteTrigger).not.toBeNull();
    if (mainSiteTrigger instanceof HTMLElement) {
      fireEvent.pointerMove(document.body, { pointerType: 'mouse' });
      fireEvent.pointerEnter(mainSiteTrigger, { pointerType: 'mouse' });
    }
    await screen.findByText('去主站');

    await user.click(screen.getByRole('tab', { name: '紧凑表' }));
    await screen.findByTestId('works-compact-table');
    expect(useUiStore.getState().worksViewMode).toBe('table');

    expect(screen.getByText('+1')).toBeTruthy();

    const disabledPublishButton = screen.getByRole('button', { name: '发布' });
    expect(disabledPublishButton).toHaveProperty('disabled', true);
    const publishTrigger = disabledPublishButton.closest('[data-slot="tooltip-trigger"]');
    expect(publishTrigger).not.toBeNull();
    if (publishTrigger instanceof HTMLElement) {
      await user.click(publishTrigger);
    }
    expect(router.state.location.pathname).toBe('/works');

    await user.click(screen.getByRole('button', { name: '《已上架小说》更多操作' }));
    expect(screen.queryByRole('menuitem', { name: '进入工作室' })).toBeNull();
    expect(await screen.findByRole('menuitem', { name: '去主站查看' })).toBeTruthy();
    const disabledDeleteItem = screen.getByRole('menuitem', { name: '删除作品' });
    expect(disabledDeleteItem.getAttribute('aria-disabled')).toBe('true');
    await user.keyboard('{Escape}');

    await user.click(screen.getByText('0/0'));
    await screen.findByTestId('route-stub-work-studio');
    expect(router.state.location.pathname).toBe('/works/11');
  });

  it('页码越界（total > 0 且当前页为空）时展示「当前页没有作品」并提供回到第 1 页', async () => {
    const user = userEvent.setup();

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

    const { router } = renderLibraryWithRouter('/works?page=99');

    await screen.findByText('当前页没有作品');
    expect(screen.queryByText('藏书室还没有作品')).toBeNull();

    await user.click(screen.getByRole('button', { name: '回到第 1 页' }));
    await waitFor(() => {
      expect(router.state.location.search).toEqual({});
    });
  });

  it('删除第 2 页最后一条作品后自动回退到第 1 页', async () => {
    const user = userEvent.setup();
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

    const { router } = renderLibraryWithRouter('/works?page=2');

    await screen.findByText('末页独苗');
    await user.click(screen.getByRole('button', { name: '《末页独苗》更多操作' }));
    await user.click(await screen.findByRole('menuitem', { name: '删除作品' }));
    await screen.findByText('确认删除');
    await user.click(screen.getByRole('button', { name: '确认删除' }));

    await waitFor(() => {
      expect(router.state.location.search).toEqual({});
    });
  });
});
