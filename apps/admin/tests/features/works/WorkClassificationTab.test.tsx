import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import { WorkClassificationTab } from '@/features/works/WorkClassificationTab';
import { orpc } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import { AdminWorkApplyTagBodySchema } from '@moelian/contracts/admin';
import type {
  AdminWorkApplyTagBody,
  AdminWorkDetail,
  AdminWorkReaderClassificationSummaryOutput,
} from '@moelian/contracts/admin';

import { jsonResponse } from '../auth/auth-test-helpers';
import { createSampleWorkDetail, resolveRequestUrl } from './works-test-helpers';

const REPLACE_ENDING_DESC_RE = /本作当前正式结局为「OE」，确认替换为「HE」吗？/;

const createSummaryState = (
  initialEndingTagId: number | null,
  initialGenreIds: ReadonlyArray<number>,
): AdminWorkReaderClassificationSummaryOutput => {
  const genreSet = new Set(initialGenreIds);
  const officialTags = [
    ...(initialEndingTagId === 10 ? [{ id: 10, name: 'HE', kind: 'Ending' as const }] : []),
    ...(initialEndingTagId === 12 ? [{ id: 12, name: 'OE', kind: 'Ending' as const }] : []),
    ...(genreSet.has(1) ? [{ id: 1, name: '校园', kind: 'Genre' as const }] : []),
    ...(genreSet.has(2) ? [{ id: 2, name: '双向暗恋', kind: 'Genre' as const }] : []),
  ];

  return {
    workId: 28,
    title: '白夜回声',
    serialStatus: 'Completed',
    officialTags,
    totals: {
      all: 64,
      firstChapter: 20,
      serialLatestChapter: 14,
      completedLastChapter: 30,
    },
    endings: [
      {
        tagId: 10,
        name: 'HE',
        deleted: false,
        count: 42,
        adopted: initialEndingTagId === 10,
      },
      {
        tagId: 12,
        name: 'OE',
        deleted: false,
        count: 15,
        adopted: initialEndingTagId === 12,
      },
      {
        tagId: 13,
        name: '已删旧结局',
        deleted: true,
        count: 3,
        adopted: false,
      },
    ],
    genres: [
      {
        tagId: 1,
        name: '校园',
        deleted: false,
        total: 38,
        firstChapter: 12,
        serialLatestChapter: 8,
        completedLastChapter: 18,
        adopted: genreSet.has(1),
      },
      {
        tagId: 2,
        name: '双向暗恋',
        deleted: false,
        total: 24,
        firstChapter: 8,
        serialLatestChapter: 6,
        completedLastChapter: 10,
        adopted: genreSet.has(2),
      },
      {
        tagId: 3,
        name: '已删旧题材',
        deleted: true,
        total: 5,
        firstChapter: 2,
        serialLatestChapter: 1,
        completedLastChapter: 2,
        adopted: false,
      },
    ],
  };
};

const renderClassificationTab = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <WorkClassificationTab workId={28} />
      <ConfirmDialog />
    </QueryClientProvider>,
  );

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

describe('WorkClassificationTab', () => {
  it('支持无旧结局直接设动态结局（含非 HE/BE 的 OE）、立即回填 works.get 缓存与替换旧结局 confirm 拦截', async () => {
    const user = userEvent.setup();
    let currentEndingId: number | null = null;
    let currentGenres: Array<number> = [1];
    const appliedPayloads: Array<AdminWorkApplyTagBody> = [];

    const workGetQueryKey = orpc.admin.works.get.queryKey({ input: { params: { id: 28 } } });
    queryClient.setQueryData<AdminWorkDetail>(
      workGetQueryKey,
      createSampleWorkDetail({
        tags: [{ id: 1, name: '校园', kind: 'Genre' }],
      }),
    );

    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = resolveRequestUrl(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/admin/works/28/reader-classifications') && method === 'GET') {
          return jsonResponse(createSummaryState(currentEndingId, currentGenres));
        }
        if (url.includes('/admin/works/28/tags/apply') && method === 'PATCH') {
          const body = AdminWorkApplyTagBodySchema.parse(
            typeof init?.body === 'string' ? JSON.parse(init.body) : {},
          );
          appliedPayloads.push(body);
          if (body.action === 'setEnding') {
            currentEndingId = body.tagId;
          } else if (body.action === 'addGenre') {
            currentGenres = [...new Set([...currentGenres, body.tagId])];
          } else {
            currentGenres = currentGenres.filter((id) => id !== body.tagId);
          }
          return jsonResponse({
            tags: createSummaryState(currentEndingId, currentGenres).officialTags,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderClassificationTab();

    await screen.findByText('64');
    expect(screen.getByText('OE')).toBeTruthy();
    expect(screen.getByText('已删旧结局')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '将 OE 设为正式结局' }));

    await screen.findByText('结局：OE');
    expect(screen.queryByText('替换当前正式结局？')).toBeNull();
    expect(appliedPayloads).toEqual([{ action: 'setEnding', tagId: 12 }]);

    // 采纳后立即同步回填 works.get 缓存，不等异步重拉。
    const patchedWork = queryClient.getQueryData<AdminWorkDetail>(workGetQueryKey);
    expect(patchedWork?.tags).toEqual([
      { id: 12, name: 'OE', kind: 'Ending' },
      { id: 1, name: '校园', kind: 'Genre' },
    ]);

    const invalidatedKeys = invalidateSpy.mock.calls.map((call) => call[0]?.queryKey);
    expect(invalidatedKeys).toContainEqual(
      orpc.admin.readerClassifications.summary.key({ input: { params: { id: 28 } } }),
    );
    expect(invalidatedKeys).toContainEqual(
      orpc.admin.works.get.key({ input: { params: { id: 28 } } }),
    );

    await user.click(screen.getByRole('button', { name: '将 HE 设为正式结局' }));
    await screen.findByText('替换当前正式结局？');
    expect(screen.getByText(REPLACE_ENDING_DESC_RE)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '取消' }));
    await waitFor(() => {
      expect(screen.queryByText('替换当前正式结局？')).toBeNull();
    });
    expect(appliedPayloads).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: '将 HE 设为正式结局' }));
    await screen.findByText('替换当前正式结局？');
    await user.click(screen.getByRole('button', { name: '确认替换' }));

    await screen.findByText('结局：HE');
    expect(appliedPayloads).toEqual([
      { action: 'setEnding', tagId: 12 },
      { action: 'setEnding', tagId: 10 },
    ]);

    expect(screen.getByRole('button', { name: '将 已删旧结局 设为正式结局' })).toHaveProperty(
      'disabled',
      true,
    );
  });

  it('支持题材表原地采纳、移除与已删除题材禁采纳', async () => {
    const user = userEvent.setup();
    let currentGenres: Array<number> = [1];
    const appliedPayloads: Array<AdminWorkApplyTagBody> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = resolveRequestUrl(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/admin/works/28/reader-classifications') && method === 'GET') {
          return jsonResponse(createSummaryState(10, currentGenres));
        }
        if (url.includes('/admin/works/28/tags/apply') && method === 'PATCH') {
          const body = AdminWorkApplyTagBodySchema.parse(
            typeof init?.body === 'string' ? JSON.parse(init.body) : {},
          );
          appliedPayloads.push(body);
          if (body.action === 'addGenre') {
            currentGenres = [...new Set([...currentGenres, body.tagId])];
          } else if (body.action === 'removeGenre') {
            currentGenres = currentGenres.filter((id) => id !== body.tagId);
          }
          return jsonResponse({
            tags: createSummaryState(10, currentGenres).officialTags,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderClassificationTab();

    await screen.findByRole('table', { name: '读者题材投票汇总表' });

    await user.click(screen.getByRole('button', { name: '采纳题材 双向暗恋' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '移除题材 双向暗恋' })).toBeTruthy();
    });

    await user.click(screen.getByRole('button', { name: '移除题材 校园' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '采纳题材 校园' })).toBeTruthy();
    });

    expect(screen.getByRole('button', { name: '采纳题材 已删旧题材' })).toHaveProperty(
      'disabled',
      true,
    );

    expect(appliedPayloads).toEqual([
      { action: 'addGenre', tagId: 2 },
      { action: 'removeGenre', tagId: 1 },
    ]);
  });
});
