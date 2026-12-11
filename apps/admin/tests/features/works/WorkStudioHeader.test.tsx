import { QueryClientProvider, useQueryClient } from '@tanstack/react-query';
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
import {
  toggleWorkPublishStatus,
  WORK_MAIN_SITE_DRAFT_TOOLTIP,
  WORK_PUBLISH_GUARD_TOOLTIP,
} from '@/features/works/work-actions';
import { WorkStudioHeader } from '@/features/works/WorkStudioHeader';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import type { AdminWorkDetail } from '@moelian/contracts/admin';
import { PublishStatus } from '@moelian/contracts/common';

import { jsonResponse } from '../auth/auth-test-helpers';
import { createSampleWorkDetail, resolveRequestUrl } from './works-test-helpers';

const BASE_WORK = createSampleWorkDetail();

interface HeaderHarnessProps {
  initialWork: AdminWorkDetail;
  mainSiteUrl?: string;
  onRequestUpload?: () => void;
  onPulse?: (nextKey: number) => void;
}

const WorkStudioHeaderHarness = ({
  initialWork,
  mainSiteUrl = 'https://moelian.example',
  onRequestUpload = vi.fn<() => void>(),
  onPulse,
}: HeaderHarnessProps) => {
  const client = useQueryClient();
  const [work, setWork] = useState<AdminWorkDetail>(initialWork);
  const [pulseKey, setPulseKey] = useState(0);
  const [isToggling, setIsToggling] = useState(false);

  const handleToggle = async (): Promise<void> => {
    const result = await toggleWorkPublishStatus(client, work, setIsToggling);
    if (result.outcome === 'updated') {
      setWork((prev) => ({ ...prev, status: result.nextStatus }));
      if (result.nextStatus === PublishStatus.Published) {
        const nextKey = pulseKey + 1;
        setPulseKey(nextKey);
        onPulse?.(nextKey);
      }
    }
  };

  return (
    <WorkStudioHeader
      isTogglingStatus={isToggling}
      mainSiteUrl={mainSiteUrl}
      publishPulseKey={pulseKey}
      work={work}
      onRequestUpload={onRequestUpload}
      onToggleStatus={() => void handleToggle()}
    />
  );
};

const renderHeaderWithRouter = (props: HeaderHarnessProps) => {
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
    component: () => <div>书库</div>,
  });

  const studioRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/works/$workId',
    component: () => <WorkStudioHeaderHarness {...props} />,
  });

  const router = createRouter({
    routeTree: rootRoute.addChildren([worksIndexRoute, studioRoute]),
    history: createMemoryHistory({ initialEntries: [`/works/${props.initialWork.id}`] }),
  });

  return render(<RouterProvider router={router} />);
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

describe('WorkStudioHeader', () => {
  it('0 已发布章节时禁用点亮上架按钮并通过 Tooltip 展示原因，草稿态禁用主站查看', async () => {
    renderHeaderWithRouter({ initialWork: BASE_WORK });

    const publishButton = await screen.findByRole('button', { name: '点亮上架' });
    expect(publishButton).toHaveProperty('disabled', true);

    const mainSiteButton = screen.getByRole('button', { name: '主站查看' });
    expect(mainSiteButton).toHaveProperty('disabled', true);

    const mainSiteTrigger = mainSiteButton.closest('[data-slot="tooltip-trigger"]');
    const publishTrigger = publishButton.closest('[data-slot="tooltip-trigger"]');
    expect(mainSiteTrigger).not.toBeNull();
    expect(publishTrigger).not.toBeNull();

    if (mainSiteTrigger instanceof HTMLElement) {
      fireEvent.keyDown(document.body, { key: 'Tab' });
      mainSiteTrigger.focus();
    }
    await screen.findByText(WORK_MAIN_SITE_DRAFT_TOOLTIP);

    if (publishTrigger instanceof HTMLElement) {
      fireEvent.keyDown(document.body, { key: 'Tab' });
      publishTrigger.focus();
    }
    await screen.findByText(WORK_PUBLISH_GUARD_TOOLTIP);
  });

  it('有已发布章节时一键上架触发 PublishPulse 点亮，已上架转草稿前强制 confirm 确认', async () => {
    const user = userEvent.setup();
    const statusRequests: Array<unknown> = [];
    const onPulse = vi.fn<(nextKey: number) => void>();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/works/28/status') && init?.method === 'PATCH') {
          statusRequests.push(typeof init.body === 'string' ? JSON.parse(init.body) : undefined);
          return new Response(null, { status: 204 });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderHeaderWithRouter({
      initialWork: {
        ...BASE_WORK,
        publishedChapterCount: 2,
      },
      onPulse,
    });

    const publishButton = await screen.findByRole('button', { name: '点亮上架' });
    expect(publishButton).toHaveProperty('disabled', false);
    expect(onPulse).not.toHaveBeenCalled();

    await user.click(publishButton);

    await screen.findByText('已上架');
    expect(statusRequests).toEqual([{ status: 'Published' }]);
    expect(onPulse).toHaveBeenCalledWith(1);

    await user.click(screen.getByRole('button', { name: '转为草稿' }));
    await screen.findByText('下架作品？');
    await user.click(screen.getByRole('button', { name: '取消' }));
    await waitFor(() => {
      expect(screen.queryByText('下架作品？')).toBeNull();
    });
    expect(statusRequests).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: '转为草稿' }));
    await screen.findByText('下架作品？');
    await user.click(screen.getByRole('button', { name: '确认转为草稿' }));

    await screen.findByText('草稿');
    expect(statusRequests).toEqual([{ status: 'Published' }, { status: 'Draft' }]);
  });

  it('已上架作品按 contentType 分别拼接主站 /manga/{id} 与 /novel/{id} 外链', async () => {
    const first = renderHeaderWithRouter({
      initialWork: {
        ...BASE_WORK,
        id: 28,
        contentType: 'Manga',
        status: 'Published',
        publishedChapterCount: 2,
      },
      mainSiteUrl: 'https://moelian.longlian.online/',
    });

    const mangaLink = await screen.findByRole('link', { name: '主站查看' });
    expect(mangaLink.getAttribute('href')).toBe('https://moelian.longlian.online/manga/28');
    expect(mangaLink.getAttribute('target')).toBe('_blank');
    expect(mangaLink.getAttribute('rel')).toBe('noopener noreferrer');

    first.unmount();

    renderHeaderWithRouter({
      initialWork: {
        ...BASE_WORK,
        id: 95,
        contentType: 'Novel',
        status: 'Published',
        publishedChapterCount: 1,
      },
      mainSiteUrl: 'http://localhost:3000',
    });

    const novelLink = await screen.findByRole('link', { name: '主站查看' });
    expect(novelLink.getAttribute('href')).toBe('http://localhost:3000/novel/95');
  });
});
