import { Button, Modal } from '@heroui/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { domLayout, LazyMotion } from 'motion/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import {
  ChapterEditDialogShell,
  ChapterSubmitErrorBanner,
} from '@/features/chapters/ChapterEditDialogShell';
import type { ChapterEditTarget } from '@/features/chapters/ChapterEditDialogShell';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import { ContentType, PublishStatus } from '@moelian/contracts/common';

import { jsonResponse } from '../auth/auth-test-helpers';

const PUBLISHED_NOTICE_RE = /当前章节已发布上线，保存后读者端将即时呈现最新测试内容/;

const renderWithProviders = (node: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <LazyMotion features={domLayout} strict>
        {node}
        <ConfirmDialog />
      </LazyMotion>
    </QueryClientProvider>,
  );

const SAMPLE_CHAPTER: ChapterEditTarget = {
  id: 301,
  title: '第一话 初遇',
  status: PublishStatus.Published,
};

const SAMPLE_NOVEL_PREVIEW = {
  chapterId: 301,
  title: '第一话 初遇',
  contentType: ContentType.Novel,
  wordCount: 120,
  blocks: [{ type: 'text', content: '示例正文' }],
};

const buildExitRetentionShell = (isOpen: boolean) => (
  <QueryClientProvider client={queryClient}>
    <LazyMotion features={domLayout} strict>
      <ChapterEditDialogShell
        chapter={SAMPLE_CHAPTER}
        contentNoun="测试内容"
        dialogClassName="flex max-h-[88dvh] flex-col"
        dialogTestId="shell-exit-dialog"
        discardConfirm={{
          title: '放弃未保存的修改？',
          description: '关闭后将丢失改动。',
          cancelLabel: '继续编辑',
        }}
        errorFallbackMessage="加载失败"
        errorTitle="无法加载内容"
        extractPreview={(data) => (data.contentType === ContentType.Novel ? data : null)}
        icon={<span aria-hidden="true">I</span>}
        isBusy={false}
        isOpen={isOpen}
        renderEditor={({ chapter }) => (
          <Modal.Body>
            <div data-testid="shell-editor-body">已加载：{chapter.title}</div>
          </Modal.Body>
        )}
        renderSkeleton={() => <div data-testid="shell-skeleton" />}
        saveButtonLabel="保存测试"
        titlePrefix="测试编辑"
        onOpenChange={() => undefined}
      />
      <ConfirmDialog />
    </LazyMotion>
  </QueryClientProvider>
);

beforeEach(() => {
  queryClient.clear();
  useConfirmStore.getState().reset();
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  useConfirmStore.getState().reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('ChapterEditDialogShell', () => {
  it('加载态渲染已发布提示，失败后展示错误态并支持重试加载进编辑器', async () => {
    const user = userEvent.setup();
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => {
        calls += 1;
        if (calls === 1) {
          return jsonResponse({ message: '服务暂不可用' }, 500);
        }
        return jsonResponse(SAMPLE_NOVEL_PREVIEW);
      }),
    );

    renderWithProviders(
      <ChapterEditDialogShell
        chapter={SAMPLE_CHAPTER}
        contentNoun="测试内容"
        dialogClassName="flex max-h-[88dvh] flex-col"
        dialogTestId="shell-test-dialog"
        discardConfirm={{
          title: '放弃未保存的修改？',
          description: '关闭后将丢失改动。',
          cancelLabel: '继续编辑',
        }}
        errorFallbackMessage="加载失败"
        errorTitle="无法加载内容"
        extractPreview={(data) => (data.contentType === ContentType.Novel ? data : null)}
        icon={<span aria-hidden="true">I</span>}
        isBusy={false}
        isOpen
        renderEditor={({ chapter }) => (
          <Modal.Body>
            <div data-testid="shell-editor-body">已加载：{chapter.title}</div>
          </Modal.Body>
        )}
        renderSkeleton={() => <div data-testid="shell-skeleton" />}
        saveButtonLabel="保存测试"
        titlePrefix="测试编辑"
        onOpenChange={() => undefined}
      />,
    );

    expect(await screen.findByText('无法加载内容')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '重试' }));

    const body = await screen.findByTestId('shell-editor-body');
    expect(body.textContent).toBe('已加载：第一话 初遇');
    expect(calls).toBe(2);
  });

  it('存在未保存改动时拦截关闭并弹出确认，忙碌态与嵌套浮层打开时阻止关闭', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn<(open: boolean) => void>();

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => jsonResponse(SAMPLE_NOVEL_PREVIEW)),
    );

    const renderShell = (overrides: { isBusy?: boolean; isOverlayOpen?: boolean } = {}) => (
      <ChapterEditDialogShell
        chapter={SAMPLE_CHAPTER}
        contentNoun="测试内容"
        dialogClassName="flex max-h-[88dvh] flex-col"
        dialogTestId="shell-test-dialog"
        discardConfirm={{
          title: '放弃未保存的修改？',
          description: '关闭后将丢失改动。',
          cancelLabel: '继续编辑',
        }}
        errorFallbackMessage="加载失败"
        errorTitle="无法加载内容"
        extractPreview={(data) => (data.contentType === ContentType.Novel ? data : null)}
        icon={<span aria-hidden="true">I</span>}
        isBusy={overrides.isBusy ?? false}
        isOpen
        isOverlayOpen={overrides.isOverlayOpen ?? false}
        renderEditor={({ formKey, dirtyFormKeyRef, onRequestClose }) => (
          <>
            <Modal.Body>
              <Button
                type="button"
                onPress={() => {
                  dirtyFormKeyRef.current = formKey;
                }}
              >
                标记已改
              </Button>
            </Modal.Body>
            <Modal.Footer>
              <Button type="button" onPress={onRequestClose}>
                取消关闭
              </Button>
            </Modal.Footer>
          </>
        )}
        renderSkeleton={() => <div />}
        saveButtonLabel="保存测试"
        titlePrefix="测试编辑"
        onOpenChange={onOpenChange}
      />
    );

    const { rerender } = renderWithProviders(renderShell());
    await screen.findByRole('button', { name: '标记已改' });

    await user.click(screen.getByRole('button', { name: '标记已改' }));
    await user.click(screen.getByRole('button', { name: '取消关闭' }));
    expect(await screen.findByText('放弃未保存的修改？')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '继续编辑' }));
    expect(onOpenChange).not.toHaveBeenCalled();

    rerender(
      <QueryClientProvider client={queryClient}>
        <LazyMotion features={domLayout} strict>
          {renderShell({ isBusy: true })}
          <ConfirmDialog />
        </LazyMotion>
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole('button', { name: '取消关闭' }));
    expect(onOpenChange).not.toHaveBeenCalled();

    rerender(
      <QueryClientProvider client={queryClient}>
        <LazyMotion features={domLayout} strict>
          {renderShell({ isOverlayOpen: true })}
          <ConfirmDialog />
        </LazyMotion>
      </QueryClientProvider>,
    );
    await user.keyboard('{Escape}');
    expect(onOpenChange).not.toHaveBeenCalled();

    rerender(
      <QueryClientProvider client={queryClient}>
        <LazyMotion features={domLayout} strict>
          {renderShell()}
          <ConfirmDialog />
        </LazyMotion>
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole('button', { name: '取消关闭' }));
    expect(await screen.findByText('放弃未保存的修改？')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '放弃修改' }));
    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  it('在加载中展示已发布提示条并渲染骨架屏', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() => new Promise<Response>(() => undefined)),
    );

    renderWithProviders(
      <ChapterEditDialogShell
        chapter={SAMPLE_CHAPTER}
        contentNoun="测试内容"
        dialogClassName="flex max-h-[88dvh] flex-col"
        dialogTestId="shell-loading-dialog"
        discardConfirm={{
          title: '放弃？',
          description: '放弃',
          cancelLabel: '继续',
        }}
        errorFallbackMessage="加载失败"
        errorTitle="无法加载"
        extractPreview={() => null}
        icon={<span aria-hidden="true">I</span>}
        isBusy={false}
        isOpen
        renderEditor={() => null}
        renderSkeleton={() => <div data-testid="shell-skeleton" />}
        saveButtonLabel="保存测试"
        titlePrefix="测试编辑"
        onOpenChange={() => undefined}
      />,
    );

    expect(await screen.findByText(PUBLISHED_NOTICE_RE)).toBeTruthy();
    expect(screen.getByTestId('shell-skeleton')).toBeTruthy();
  });

  it('ChapterSubmitErrorBanner 在 409 冲突态展示重载动作并触发回调', async () => {
    const user = userEvent.setup();
    const onReloadLatest = vi.fn<() => void>();

    renderWithProviders(
      <ChapterSubmitErrorBanner
        error={{ kind: 'conflict', message: '已被其他人更新' }}
        reloadLabel="重新加载最新内容"
        onReloadLatest={onReloadLatest}
      />,
    );

    expect(screen.getByText('已被其他人更新')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '重新加载最新内容' }));
    expect(onReloadLatest).toHaveBeenCalledTimes(1);
  });

  it('保存关闭且缓存失效进入退场动画期间保持已渲染编辑器，不闪回骨架屏', async () => {
    const realGetComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudoElt) => {
      const base = realGetComputedStyle(element, pseudoElt);
      if (element.getAttribute('data-exiting') === 'true') {
        return new Proxy(base, {
          get(target, prop, receiver) {
            if (prop === 'animationName') {
              return 'heroui-overlay-exit';
            }
            if (prop === 'animationDuration') {
              return '100ms';
            }
            const value: unknown = Reflect.get(target, prop, receiver);
            if (typeof value === 'function') {
              return (...args: Array<unknown>): unknown => Reflect.apply(value, target, args);
            }
            return value;
          },
        });
      }
      return base;
    });

    let callCount = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() => {
        callCount += 1;
        if (callCount === 1) {
          return Promise.resolve(jsonResponse(SAMPLE_NOVEL_PREVIEW));
        }
        return new Promise<Response>(() => undefined);
      }),
    );

    const { rerender } = render(buildExitRetentionShell(true));
    expect((await screen.findByTestId('shell-editor-body')).textContent).toBe(
      '已加载：第一话 初遇',
    );

    void queryClient.invalidateQueries();
    rerender(buildExitRetentionShell(false));

    const backdrop = document.querySelector('[data-slot="modal-backdrop"][data-exiting="true"]');
    expect(backdrop).toBeTruthy();
    expect(screen.getByTestId('shell-editor-body').textContent).toBe('已加载：第一话 初遇');
    expect(screen.queryByTestId('shell-skeleton')).toBeNull();
  });
});
