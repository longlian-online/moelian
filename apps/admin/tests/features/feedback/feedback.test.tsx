import { toast } from '@heroui/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FeedbackPageView } from '@/features/feedback/FeedbackPage';
import { FEEDBACK_PAGE_SIZE, feedbackSearchSchema } from '@/features/feedback/search';
import type { FeedbackSearch } from '@/features/feedback/search';
import * as clipboardModule from '@/lib/clipboard';
import { queryClient } from '@/lib/query-client';
import type { AdminFeedbackListItem } from '@moelian/contracts/admin';
import { formatSiteDateTime } from '@moelian/contracts/common';

import { jsonResponse } from '../auth/auth-test-helpers';

const SAMPLE_FEEDBACKS: ReadonlyArray<AdminFeedbackListItem> = [
  {
    id: 21,
    content: '非常喜欢白夜回声！\n希望能多更新几话。',
    contact: 'reader@moelian.test',
    createdAt: '2026-11-18T12:30:00.000Z',
  },
  {
    id: 20,
    content: '阅读器夜间缩放很顺滑，辛苦站务组了。',
    contact: null,
    createdAt: '2026-11-17T03:15:00.000Z',
  },
];

const renderFeedbackView = (
  search: FeedbackSearch = { page: 1 },
  onSearchChange: (next: FeedbackSearch) => void = vi.fn<(next: FeedbackSearch) => void>(),
) =>
  render(
    <QueryClientProvider client={queryClient}>
      <FeedbackPageView search={search} onSearchChange={onSearchChange} />
    </QueryClientProvider>,
  );

beforeEach(() => {
  queryClient.clear();
});

afterEach(async () => {
  cleanup();
  await queryClient.cancelQueries();
  queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('feedbackSearchSchema', () => {
  it('校验合法参数并兼容布尔与字符串 hasContact，非法值安全回退', () => {
    expect(FEEDBACK_PAGE_SIZE).toBe(20);
    expect(feedbackSearchSchema.parse({ q: '  白夜  ', hasContact: 'true', page: '3' })).toEqual({
      q: '白夜',
      hasContact: true,
      page: 3,
    });
    expect(feedbackSearchSchema.parse({ q: 'x'.repeat(101), hasContact: 'bad', page: 0 })).toEqual({
      q: undefined,
      hasContact: undefined,
      page: 1,
    });
  });
});

describe('FeedbackPageView', () => {
  it('渲染温暖留白卡片流、多行来信正文与站点时区时间，且无工单状态或删除按钮', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => jsonResponse({ items: SAMPLE_FEEDBACKS, total: 2 })),
    );

    renderFeedbackView();

    const firstParagraph = await screen.findByText('非常喜欢白夜回声！ 希望能多更新几话。');
    expect(firstParagraph.textContent).toBe('非常喜欢白夜回声！\n希望能多更新几话。');
    expect(screen.getByText(formatSiteDateTime('2026-11-18T12:30:00.000Z', 'minute'))).toBeTruthy();
    expect(screen.getByText('reader@moelian.test')).toBeTruthy();
    expect(screen.getByText('匿名来信（未留联系方式）')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '删除' })).toBeNull();
    expect(screen.queryByText('已处理')).toBeNull();
  });

  it('支持切换“仅看留有联系方式”开关与一键复制联系方式成功/失败提示', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => jsonResponse({ items: SAMPLE_FEEDBACKS, total: 2 })),
    );
    const copySpy = vi
      .spyOn(clipboardModule, 'copyToClipboard')
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const toastSuccessSpy = vi.spyOn(toast, 'success');
    const toastDangerSpy = vi.spyOn(toast, 'danger');
    const onSearchChange = vi.fn<(next: FeedbackSearch) => void>();

    renderFeedbackView({ page: 2 }, onSearchChange);
    expect(await screen.findByText('reader@moelian.test')).toBeTruthy();

    await user.click(screen.getByRole('switch'));
    expect(onSearchChange).toHaveBeenCalledWith({
      hasContact: true,
      page: 1,
    });

    const copyBtn = screen.getByRole('button', { name: '复制第 21 条来信联系方式' });
    await user.click(copyBtn);
    expect(copySpy).toHaveBeenCalledWith('reader@moelian.test');
    expect(toastSuccessSpy).toHaveBeenCalledWith('已复制联系方式');

    await user.click(copyBtn);
    expect(toastDangerSpy).toHaveBeenCalledWith('复制失败，请手动复制');
  });

  it('筛选无结果时展示友好空态并支持一键清空筛选', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => jsonResponse({ items: [], total: 0 })),
    );
    const onSearchChange = vi.fn<(next: FeedbackSearch) => void>();

    renderFeedbackView({ q: '不存在', hasContact: true, page: 1 }, onSearchChange);
    expect(await screen.findByText('暂无匹配的来信')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '清空筛选' }));
    expect(onSearchChange).toHaveBeenCalledWith({
      q: undefined,
      hasContact: undefined,
      page: 1,
    });
  });

  it('首屏请求失败后点击重试立即切换骨架加载，不被旧错误遮蔽', async () => {
    const user = userEvent.setup();
    const retryDeferred = Promise.withResolvers<Response>();
    let callCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => {
        callCount += 1;
        if (callCount === 1) {
          return new Response(JSON.stringify({ message: '服务暂不可用' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return retryDeferred.promise;
      }),
    );

    renderFeedbackView();
    const retryBtn = await screen.findByRole('button', { name: '重试' });

    await user.click(retryBtn);
    expect(await screen.findByTestId('feedback-skeleton-list')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '重试' })).toBeNull();

    retryDeferred.resolve(jsonResponse({ items: SAMPLE_FEEDBACKS, total: 2 }));
    expect(await screen.findByText('reader@moelian.test')).toBeTruthy();
  });

  it('支持通过卡片或详情按钮打开来信详情弹窗，并支持上下封切换与复制正文/联系方式', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => jsonResponse({ items: SAMPLE_FEEDBACKS, total: 2 })),
    );
    const copySpy = vi.spyOn(clipboardModule, 'copyToClipboard').mockResolvedValue(true);
    const toastSuccessSpy = vi.spyOn(toast, 'success');

    renderFeedbackView();
    await screen.findByText('reader@moelian.test');

    await user.click(screen.getByRole('button', { name: '查看第 21 条来信详情' }));
    const dialog = await screen.findByTestId('feedback-detail-dialog');
    const dialogQueries = within(dialog);

    expect(dialogQueries.getByText('#21')).toBeTruthy();
    expect(dialogQueries.getByText('本页第 1 / 2 封')).toBeTruthy();
    expect(
      dialogQueries.getByText(formatSiteDateTime('2026-11-18T12:30:00.000Z', 'second')),
    ).toBeTruthy();
    expect(dialogQueries.getByText('reader@moelian.test')).toBeTruthy();

    const prevButton = dialogQueries.getByRole('button', { name: '上一封来信' });
    const nextButton = dialogQueries.getByRole('button', { name: '下一封来信' });
    expect(prevButton.hasAttribute('disabled')).toBe(true);
    expect(nextButton.hasAttribute('disabled')).toBe(false);

    await user.click(dialogQueries.getByRole('button', { name: '复制来信正文' }));
    expect(copySpy).toHaveBeenCalledWith('非常喜欢白夜回声！\n希望能多更新几话。');
    expect(toastSuccessSpy).toHaveBeenCalledWith('已复制来信正文');

    await user.click(dialogQueries.getByRole('button', { name: '复制来信联系方式' }));
    expect(copySpy).toHaveBeenCalledWith('reader@moelian.test');
    expect(toastSuccessSpy).toHaveBeenCalledWith('已复制联系方式');

    await user.click(nextButton);
    expect(dialogQueries.getByText('#20')).toBeTruthy();
    expect(dialogQueries.getByText('本页第 2 / 2 封')).toBeTruthy();
    expect(dialogQueries.getByText('匿名来信（未留联系方式）')).toBeTruthy();
    expect(nextButton.hasAttribute('disabled')).toBe(true);
    expect(prevButton.hasAttribute('disabled')).toBe(false);

    await user.click(dialogQueries.getByRole('button', { name: '关闭' }));
    await waitFor(() => {
      expect(screen.queryByTestId('feedback-detail-dialog')).toBeNull();
    });

    await user.click(screen.getByRole('button', { name: '打开第 20 条来信全文弹窗' }));
    const reopenedDialog = await screen.findByTestId('feedback-detail-dialog');
    expect(within(reopenedDialog).getByText('#20')).toBeTruthy();
  });
});
