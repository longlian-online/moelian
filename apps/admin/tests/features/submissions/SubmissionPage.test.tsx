import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { domLayout, LazyMotion } from 'motion/react';
import { afterEach, expect, it, vi } from 'vitest';

import { SubmissionPage } from '@/features/submissions/SubmissionPage';
import { queryClient } from '@/lib/query-client';

import { jsonResponse } from '../auth/auth-test-helpers';
import { resolveRequestUrl } from '../works/works-test-helpers';

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.unstubAllGlobals();
});

it('审核员共用章节预览，只能查看待审章节，不能直接编辑', async () => {
  const user = userEvent.setup();
  const work = {
    id: 3,
    contentType: 'Novel',
    title: '小城',
    author: '景',
    description: '',
    lengthType: 'Short',
    serialStatus: 'Serializing',
    group: null,
    tags: [],
    coverUrl: null,
    status: 'Draft',
    reviewState: 'Pending',
    reason: null,
    blocked: false,
    hasChanges: true,
    submittedAt: '2026-12-01T00:00:00Z',
    chapters: [
      {
        id: 7,
        title: '改稿',
        status: 'Draft',
        wordCount: 42,
        pageCount: null,
        pendingReplace: false,
      },
    ],
  };
  const calls: Array<unknown> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init) => {
      const url = resolveRequestUrl(input);
      if (url.endsWith('/review')) {
        calls.push(await new Request(url, init).json());
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/preview')) {
        calls.push(await new Request(url, init).json());
        return jsonResponse([{ type: 'text', content: '新正文' }]);
      }
      return jsonResponse({ accounts: [], works: [work], more: false });
    }),
  );
  render(
    <QueryClientProvider client={queryClient}>
      <LazyMotion features={domLayout} strict>
        <SubmissionPage />
      </LazyMotion>
    </QueryClientProvider>,
  );
  const click = async (name: string) => user.click(await screen.findByRole('button', { name }));
  await click('稿件审核');
  await click('通过并发布');
  await click('确认');
  await vi.waitFor(() => expect(calls).toEqual([{ approve: true, submittedAt: work.submittedAt }]));
  calls.length = 0;
  await click('改稿 · 42 字');
  await screen.findByText('新正文');
  expect(screen.queryByText('编辑正文')).toBeNull();
  expect(calls).toEqual([{ source: 'chapter', id: 7 }]);
}, 15000);
