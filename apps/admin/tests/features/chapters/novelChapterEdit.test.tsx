import { toast } from '@heroui/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { domLayout, LazyMotion } from 'motion/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import {
  buildEditableBlocksFromPreview,
  buildNovelPaperSegments,
  parsePaperTextToParagraphs,
  replacePaperTextRun,
  toNovelIndexBlocks,
  validateEditableNovelBlocks,
} from '@/features/chapters/novel/novel-blocks';
import { NovelChapterEditDialog } from '@/features/chapters/novel/NovelChapterEditDialog';
import { WorkChaptersTab } from '@/features/chapters/WorkChaptersTab';
import { WorkStudioSearchSchema } from '@/features/works/search';
import { orpc } from '@/lib/orpc/client';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import { useUiStore } from '@/stores/ui.store';
import type { AdminChapterListItem } from '@moelian/contracts/admin';
import { ContentType, PublishStatus } from '@moelian/contracts/common';

import { jsonResponse, orpcErrorResponse } from '../auth/auth-test-helpers';
import { createSampleWorkDetail, resolveRequestUrl } from '../works/works-test-helpers';

const renderWithProviders = (node: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <LazyMotion features={domLayout} strict>
        {node}
        <ConfirmDialog />
      </LazyMotion>
    </QueryClientProvider>,
  );

const createNovelChapterItem = (
  overrides: Partial<AdminChapterListItem> = {},
): AdminChapterListItem => ({
  id: 701,
  workId: 28,
  title: '第一章 雨夜',
  sortOrder: 1,
  pageCount: null,
  wordCount: 8,
  status: PublishStatus.Published,
  publishedAt: '2026-12-06T08:00:00.000Z',
  productReady: true,
  viewCount: 42,
  uploaderId: 1,
  createdAt: '2026-12-06T08:00:00.000Z',
  updatedAt: '2026-12-06T08:00:00.000Z',
  ...overrides,
});

beforeEach(() => {
  queryClient.clear();
  useConfirmStore.getState().reset();
  localStorage.clear();
  useUiStore.setState({ novelEditorMode: 'paper' });
});

afterEach(async () => {
  cleanup();
  await queryClient.cancelQueries();
  queryClient.clear();
  useConfirmStore.getState().reset();
  useUiStore.setState({ novelEditorMode: 'paper' });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('NovelBlockEditor 纯函数契约', () => {
  it('优先锁定 preview.imageKey，缺失时从 URL 尾段兜底解析并阻断非法插图标识', () => {
    const built = buildEditableBlocksFromPreview([
      { type: 'text', content: '第一段' },
      {
        type: 'img',
        url: 'https://cos.example/ExtractNovel/1/placeholder_1.webp?sign=abc',
        imageKey: 'placeholder_1',
        width: 1080,
        height: 1520,
      },
      {
        type: 'img',
        url: 'https://cos.example/ExtractNovel/1/placeholder_2.png?sign=def',
      },
      {
        type: 'img',
        url: 'https://storage.moelian.longlian.online/ExtractNovel/1/placeholder_3.webp!novel_img?token=abc&t=1766592000',
      },
      {
        type: 'img',
        url: 'https://cos.example/ExtractNovel/1/非法 名称!.png',
      },
    ]);

    expect(built.unresolvedImageCount).toBe(1);
    expect(built.items).toHaveLength(4);
    expect(toNovelIndexBlocks(built.items)).toEqual([
      { type: 'text', content: '第一段' },
      { type: 'img', url: 'placeholder_1', width: 1080, height: 1520 },
      { type: 'img', url: 'placeholder_2' },
      { type: 'img', url: 'placeholder_3' },
    ]);

    const validated = validateEditableNovelBlocks(built.items);
    expect(validated.ok).toBe(true);
    expect(validated.ok ? validated.wordCount : -1).toBe(3);
  });

  it('稿纸纯函数按插图分片并用空行拼接段落，写回时保留原 ID 且全清空兜底保留 1 段', () => {
    const items = [
      { id: 'b-0', type: 'text' as const, content: '第一段' },
      { id: 'b-1', type: 'text' as const, content: '第二段' },
      { id: 'b-2', type: 'img' as const, imageKey: 'img_001', previewUrl: 'https://cdn/1.webp' },
      { id: 'b-3', type: 'text' as const, content: '第三段' },
    ];

    const segments = buildNovelPaperSegments(items);
    expect(segments).toEqual([
      {
        kind: 'text-run',
        key: 'run-b-0',
        ordinal: 1,
        startIndex: 0,
        endIndex: 2,
        text: '第一段\n\n第二段',
        blockCount: 2,
      },
      {
        kind: 'image',
        key: 'img-b-2',
        itemIndex: 2,
        imageKey: 'img_001',
        previewUrl: 'https://cdn/1.webp',
      },
      {
        kind: 'text-run',
        key: 'run-b-3',
        ordinal: 2,
        startIndex: 3,
        endIndex: 4,
        text: '第三段',
        blockCount: 1,
      },
    ]);

    expect(parsePaperTextToParagraphs('  甲 \r\n\r\n  乙  \n\n\n 丙 ')).toEqual(['甲', '乙', '丙']);
    expect(parsePaperTextToParagraphs(' \n\n  ')).toEqual(['']);

    const firstRun = segments[0];
    expect(firstRun?.kind).toBe('text-run');
    if (firstRun?.kind !== 'text-run') {
      return;
    }
    let seq = 0;
    const replaced = replacePaperTextRun(
      items,
      firstRun,
      '修订一\n\n修订二\n\n新增三',
      () => `new-${++seq}`,
    );
    expect(replaced).toEqual([
      { id: 'b-0', type: 'text', content: '修订一' },
      { id: 'b-1', type: 'text', content: '修订二' },
      { id: 'new-1', type: 'text', content: '新增三' },
      { id: 'b-2', type: 'img', imageKey: 'img_001', previewUrl: 'https://cdn/1.webp' },
      { id: 'b-3', type: 'text', content: '第三段' },
    ]);

    const cleared = replacePaperTextRun(items, firstRun, '   ', () => `new-${++seq}`);
    expect(cleared).toEqual([
      { id: 'b-0', type: 'text', content: '' },
      { id: 'b-2', type: 'img', imageKey: 'img_001', previewUrl: 'https://cdn/1.webp' },
      { id: 'b-3', type: 'text', content: '第三段' },
    ]);
  });
});

describe('NovelChapterEditDialog', () => {
  it('默认以稿纸模式编辑并支持空行拆段、回车草稿保真，切至逐段不误脏且保存正确 blocks', async () => {
    const user = userEvent.setup();
    const savedBodies: Array<unknown> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/admin/chapters/701/preview') && method === 'GET') {
          return jsonResponse({
            chapterId: 701,
            workId: 28,
            title: '第一章 雨夜',
            contentType: ContentType.Novel,
            wordCount: 6,
            blocks: [
              { type: 'text', content: '第一段' },
              { type: 'text', content: '第二段' },
            ],
          });
        }
        if (url.includes('/admin/chapters/701/novel-index') && method === 'PUT') {
          savedBodies.push(typeof init?.body === 'string' ? JSON.parse(init.body) : undefined);
          return jsonResponse({ chapterId: 701, wordCount: 9, productId: 901 });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderWithProviders(
      <NovelChapterEditDialog
        chapter={{ id: 701, title: '第一章 雨夜', status: PublishStatus.Draft }}
        isOpen
        workId={28}
        onOpenChange={() => undefined}
      />,
    );

    const paper = await screen.findByLabelText('小说正文稿纸');
    expect(paper).toHaveProperty('value', '第一段\n\n第二段');
    expect(screen.queryByText('有未保存修改')).toBeNull();

    // 仅切换模式不会误判为有未保存修改
    await user.click(screen.getByRole('tab', { name: '逐段' }));
    expect(screen.getByLabelText('第 1 段正文')).toHaveProperty('value', '第一段');
    expect(screen.queryByText('有未保存修改')).toBeNull();
    await user.click(screen.getByRole('tab', { name: '稿纸' }));

    // 稿纸内末尾连续回车应被保留，且紧接着输入新段落可正确分块
    const paperAgain = screen.getByLabelText('小说正文稿纸');
    await user.type(paperAgain, '{Enter}{Enter}');
    expect(paperAgain).toHaveProperty('value', '第一段\n\n第二段\n\n');
    expect(screen.queryByText('有未保存修改')).toBeNull();

    await user.type(paperAgain, '第三段');
    expect(screen.getByText('有未保存修改')).toBeTruthy();
    expect(screen.getByTestId('novel-editor-word-count').textContent).toBe('共 9 字');

    await user.click(screen.getByRole('button', { name: '保存正文' }));
    await waitFor(() => {
      expect(savedBodies).toHaveLength(1);
    });
    expect(savedBodies[0]).toEqual({
      blocks: [
        { type: 'text', content: '第一段' },
        { type: 'text', content: '第二段' },
        { type: 'text', content: '第三段' },
      ],
    });
  });

  it('加载正文与锁定插图 stem，切至逐段模式支持改字、追加与移动，保存时仅回传 imageKey 并失效缓存', async () => {
    const user = userEvent.setup();
    const savedBodies: Array<unknown> = [];
    const toastSuccessSpy = vi.spyOn(toast, 'success');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/admin/chapters/701/preview') && method === 'GET') {
          return jsonResponse({
            chapterId: 701,
            workId: 28,
            title: '第一章 雨夜',
            contentType: ContentType.Novel,
            wordCount: 6,
            blocks: [
              { type: 'text', content: '旧正文第一段' },
              {
                type: 'img',
                url: 'https://cos.example/ExtractNovel/1/placeholder_1.webp?q-signature=secret',
                imageKey: 'placeholder_1',
                width: 1080,
                height: 1520,
              },
            ],
          });
        }
        if (url.includes('/admin/chapters/701/novel-index') && method === 'PUT') {
          savedBodies.push(typeof init?.body === 'string' ? JSON.parse(init.body) : undefined);
          return jsonResponse({ chapterId: 701, wordCount: 10, productId: 902 });
        }
        return jsonResponse({}, 404);
      }),
    );

    const onOpenChange = vi.fn<(open: boolean) => void>();
    renderWithProviders(
      <NovelChapterEditDialog
        chapter={{ id: 701, title: '第一章 雨夜', status: PublishStatus.Published }}
        isOpen
        workId={28}
        onOpenChange={onOpenChange}
      />,
    );

    expect(
      await screen.findByText('当前章节已发布上线，保存后读者端将即时呈现最新正文。'),
    ).toBeTruthy();
    expect(await screen.findByText('插图 · placeholder_1 · 1080×1520')).toBeTruthy();
    expect(screen.getByTestId('novel-editor-word-count').textContent).toBe('共 6 字');

    await user.click(screen.getByRole('tab', { name: '逐段' }));
    expect(screen.getByText('插图 · placeholder_1 · 1080×1520')).toBeTruthy();
    const firstTextarea = screen.getByLabelText('第 1 段正文');
    await user.clear(firstTextarea);
    await user.type(firstTextarea, '修订后的正文');
    expect(screen.getByText('有未保存修改')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '追加新段落' }));
    const thirdTextarea = screen.getByLabelText('第 3 段正文');
    await user.type(thirdTextarea, '追加段落');
    expect(screen.getByTestId('novel-editor-word-count').textContent).toBe('共 10 字');

    await user.click(screen.getByRole('button', { name: '上移第 3 块' }));
    await user.click(screen.getByRole('button', { name: '保存正文' }));

    await waitFor(() => {
      expect(savedBodies).toHaveLength(1);
    });
    expect(savedBodies[0]).toEqual({
      blocks: [
        { type: 'text', content: '修订后的正文' },
        { type: 'text', content: '追加段落' },
        { type: 'img', url: 'placeholder_1', width: 1080, height: 1520 },
      ],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: orpc.admin.chapters.list.key({ input: { params: { workId: 28 } } }),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: orpc.admin.works.get.key({ input: { params: { id: 28 } } }),
    });
    expect(toastSuccessSpy).toHaveBeenCalledWith('正文已保存（共 10 字）');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('支持移除插图保存、末块禁删、脏关闭二次确认以及 409 UPLOAD_STATE_CONFLICT 重新加载恢复', async () => {
    const user = userEvent.setup();
    let previewFetchCount = 0;
    let saveAttempt = 0;
    const savedBodies: Array<unknown> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/admin/chapters/701/preview') && method === 'GET') {
          previewFetchCount += 1;
          return jsonResponse({
            chapterId: 701,
            workId: 28,
            title: '第一章 雨夜',
            contentType: ContentType.Novel,
            wordCount: 4,
            blocks:
              previewFetchCount === 1
                ? [
                    { type: 'text', content: '原始段落' },
                    {
                      type: 'img',
                      url: 'https://cos.example/ExtractNovel/1/placeholder_1.webp',
                      imageKey: 'placeholder_1',
                    },
                  ]
                : [{ type: 'text', content: '最新服务端正文' }],
          });
        }
        if (url.includes('/admin/chapters/701/novel-index') && method === 'PUT') {
          saveAttempt += 1;
          if (saveAttempt === 1) {
            return orpcErrorResponse('UPLOAD_STATE_CONFLICT');
          }
          savedBodies.push(typeof init?.body === 'string' ? JSON.parse(init.body) : undefined);
          return jsonResponse({ chapterId: 701, wordCount: 9, productId: 905 });
        }
        return jsonResponse({}, 404);
      }),
    );

    const onOpenChange = vi.fn<(open: boolean) => void>();
    renderWithProviders(
      <NovelChapterEditDialog
        chapter={{ id: 701, title: '第一章 雨夜', status: PublishStatus.Draft }}
        isOpen
        workId={28}
        onOpenChange={onOpenChange}
      />,
    );

    await screen.findByText('插图 · placeholder_1');
    await user.click(screen.getByRole('button', { name: '移除插图 placeholder_1' }));
    expect(screen.queryByText('插图 · placeholder_1')).toBeNull();

    // 切至逐段模式验证仅剩 1 块时删除按钮禁用，再切回稿纸模式验证锁定与重载恢复
    await user.click(screen.getByRole('tab', { name: '逐段' }));
    expect(screen.getByRole('button', { name: '删除第 1 块' }).hasAttribute('disabled')).toBe(true);
    await user.click(screen.getByRole('tab', { name: '稿纸' }));

    // 脏关闭触发确认，点击继续编辑保留当前修改
    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(await screen.findByText('放弃未保存的正文修改？')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '继续编辑' }));
    expect(onOpenChange).not.toHaveBeenCalledWith(false);

    // 首次保存触发 409 冲突：编辑器立即锁定且重载按钮保持可见，杜绝状态死锁
    await user.click(screen.getByRole('button', { name: '保存正文' }));
    expect(await screen.findByText('章节正文已被其他操作更新，请重新加载后再编辑')).toBeTruthy();
    expect(screen.getByLabelText('小说正文稿纸').hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: '保存正文' }).hasAttribute('disabled')).toBe(true);

    await user.click(screen.getByRole('button', { name: '重新加载最新正文' }));
    const refreshedInput = await screen.findByLabelText('小说正文稿纸');
    expect(refreshedInput).toHaveProperty('value', '最新服务端正文');
    expect(refreshedInput.hasAttribute('disabled')).toBe(false);

    await user.type(refreshedInput, '补充');
    await user.click(screen.getByRole('button', { name: '保存正文' }));
    await waitFor(() => {
      expect(savedBodies).toHaveLength(1);
    });
    expect(savedBodies[0]).toEqual({
      blocks: [{ type: 'text', content: '最新服务端正文补充' }],
    });
  });

  it('未修改正文直接点击保存时短路关闭，不触发后端写时复制', async () => {
    const user = userEvent.setup();
    const putSpy = vi.fn<() => void>();
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/admin/chapters/701/preview') && method === 'GET') {
          return jsonResponse({
            chapterId: 701,
            workId: 28,
            title: '第一章 雨夜',
            contentType: ContentType.Novel,
            wordCount: 4,
            blocks: [{ type: 'text', content: '未改正文' }],
          });
        }
        if (url.includes('/admin/chapters/701/novel-index') && method === 'PUT') {
          putSpy();
          return jsonResponse({ chapterId: 701, wordCount: 4, productId: 906 });
        }
        return jsonResponse({}, 404);
      }),
    );

    const onOpenChange = vi.fn<(open: boolean) => void>();
    renderWithProviders(
      <NovelChapterEditDialog
        chapter={{ id: 701, title: '第一章 雨夜', status: PublishStatus.Draft }}
        isOpen
        workId={28}
        onOpenChange={onOpenChange}
      />,
    );

    await screen.findByLabelText('小说正文稿纸');
    await user.click(screen.getByRole('button', { name: '保存正文' }));
    expect(putSpy).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('保存更新后不清空 queryClient 再次打开同一章节，必须展示最新服务端正文而非旧缓存', async () => {
    const user = userEvent.setup();
    let currentServerText = '版本A正文';

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/admin/chapters/701/preview') && method === 'GET') {
          return jsonResponse({
            chapterId: 701,
            workId: 28,
            title: '第一章 雨夜',
            contentType: ContentType.Novel,
            wordCount: currentServerText.length,
            blocks: [{ type: 'text', content: currentServerText }],
          });
        }
        if (url.includes('/admin/chapters/701/novel-index') && method === 'PUT') {
          currentServerText = '版本B最新正文';
          return jsonResponse({ chapterId: 701, wordCount: 7, productId: 910 });
        }
        return jsonResponse({}, 404);
      }),
    );

    const chapter = { id: 701, title: '第一章 雨夜', status: PublishStatus.Draft };
    const { rerender } = renderWithProviders(
      <NovelChapterEditDialog
        chapter={chapter}
        isOpen
        workId={28}
        onOpenChange={() => undefined}
      />,
    );

    const firstInput = await screen.findByLabelText('小说正文稿纸');
    expect(firstInput).toHaveProperty('value', '版本A正文');

    await user.clear(firstInput);
    await user.type(firstInput, '版本B最新正文');
    await user.click(screen.getByRole('button', { name: '保存正文' }));

    await waitFor(() => {
      expect(currentServerText).toBe('版本B最新正文');
    });

    // 关闭弹窗后直接重开（保留同一 queryClient 实例）
    rerender(
      <QueryClientProvider client={queryClient}>
        <LazyMotion features={domLayout} strict>
          <NovelChapterEditDialog
            chapter={chapter}
            isOpen={false}
            workId={28}
            onOpenChange={() => undefined}
          />
          <ConfirmDialog />
        </LazyMotion>
      </QueryClientProvider>,
    );
    rerender(
      <QueryClientProvider client={queryClient}>
        <LazyMotion features={domLayout} strict>
          <NovelChapterEditDialog
            chapter={chapter}
            isOpen
            workId={28}
            onOpenChange={() => undefined}
          />
          <ConfirmDialog />
        </LazyMotion>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('小说正文稿纸')).toHaveProperty('value', '版本B最新正文');
    });
  });

  it('正文加载期间锚定已发布提示与底栏按钮，120ms 后按稿纸/逐段模式同构骨架并无缝承接正文', async () => {
    const user = userEvent.setup();
    useUiStore.setState({ novelEditorMode: 'paper' });
    const previewDeferred = Promise.withResolvers<Response>();

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/chapters/701/preview')) {
          return previewDeferred.promise;
        }
        return jsonResponse({}, 404);
      }),
    );

    renderWithProviders(
      <NovelChapterEditDialog
        chapter={{ id: 701, title: '第一章 雨夜', status: PublishStatus.Published }}
        isOpen
        workId={28}
        onOpenChange={() => undefined}
      />,
    );

    expect(
      await screen.findByText('当前章节已发布上线，保存后读者端将即时呈现最新正文。'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: '保存正文' })).toHaveProperty('disabled', true);
    expect(screen.getByTestId('novel-editor-pending-blank')).toBeTruthy();

    expect(await screen.findByTestId('novel-editor-skeleton-paper')).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: '逐段' }));
    expect(screen.getByTestId('novel-editor-skeleton-blocks')).toBeTruthy();

    previewDeferred.resolve(
      jsonResponse({
        chapterId: 701,
        workId: 28,
        title: '第一章 雨夜',
        contentType: ContentType.Novel,
        wordCount: 6,
        blocks: [{ type: 'text', content: '窗外细雨绵绵' }],
      }),
    );

    expect(await screen.findByTestId('novel-block-editor')).toBeTruthy();
    expect(screen.getByLabelText('第 1 段正文')).toHaveProperty('value', '窗外细雨绵绵');
  });
});

describe('WorkChaptersTab & ChapterPreviewModal 小说改字入口接线', () => {
  it('小说行菜单展示编辑正文（未就绪禁用），预览页脚支持一键进入编辑；漫画行菜单不出现编辑正文', async () => {
    const user = userEvent.setup();
    const readyNovelChapter = createNovelChapterItem({
      id: 701,
      title: '第一章 雨夜',
      productReady: true,
    });
    const unreadyNovelChapter = createNovelChapterItem({
      id: 702,
      title: '第二章 待就绪',
      productReady: false,
      status: PublishStatus.Draft,
    });
    const mangaChapter = createNovelChapterItem({
      id: 801,
      title: '第一话',
      pageCount: 16,
      wordCount: null,
      productReady: true,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/works/28/chapters')) {
          return jsonResponse({ items: [readyNovelChapter, unreadyNovelChapter], total: 2 });
        }
        if (url.includes('/admin/works/29/chapters')) {
          return jsonResponse({ items: [mangaChapter], total: 1 });
        }
        if (url.includes('/admin/chapters/701/preview')) {
          return jsonResponse({
            chapterId: 701,
            workId: 28,
            title: '第一章 雨夜',
            contentType: ContentType.Novel,
            wordCount: 5,
            blocks: [
              { type: 'text', content: '预览内正文' },
              {
                type: 'img',
                url: 'https://cos.example/ExtractNovel/1/placeholder_1.webp',
                imageKey: 'placeholder_1',
                width: 1080,
                height: 1520,
              },
            ],
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    const novelWork = createSampleWorkDetail({
      id: 28,
      title: '夜航小说',
      contentType: ContentType.Novel,
    });

    const { unmount } = renderWithProviders(
      <WorkChaptersTab
        search={WorkStudioSearchSchema.parse({})}
        work={novelWork}
        onReplaceChapter={() => undefined}
        onRequestUpload={() => undefined}
        onSearchChange={() => undefined}
      />,
    );

    await screen.findByText('第一章 雨夜');

    await user.click(screen.getByRole('button', { name: '更多操作 第二章 待就绪' }));
    const disabledMenuItem = await screen.findByRole('menuitem', { name: '编辑正文' });
    expect(disabledMenuItem.getAttribute('aria-disabled')).toBe('true');

    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: '预览 第一章 雨夜' }));
    const previewModal = await screen.findByTestId('novel-chapter-preview-modal');
    expect(previewModal.textContent).toContain('预览内正文');
    const previewImg = previewModal.querySelector('img');
    expect(previewImg?.getAttribute('width')).toBe('1080');
    expect(previewImg?.getAttribute('height')).toBe('1520');
    expect(previewImg?.style.aspectRatio).toBe('1080 / 1520');

    await user.click(screen.getByRole('button', { name: '编辑正文' }));
    const editDialog = await screen.findByTestId('novel-chapter-edit-dialog');
    expect(editDialog.textContent).toContain('编辑正文 · 第一章 雨夜');

    unmount();

    const mangaWork = createSampleWorkDetail({
      id: 29,
      title: '星海漫画',
      contentType: ContentType.Manga,
    });
    renderWithProviders(
      <WorkChaptersTab
        search={WorkStudioSearchSchema.parse({})}
        work={mangaWork}
        onReplaceChapter={() => undefined}
        onRequestUpload={() => undefined}
        onSearchChange={() => undefined}
      />,
    );

    await screen.findByText('第一话');
    await user.click(screen.getByRole('button', { name: '更多操作 第一话' }));
    expect(await screen.findByRole('menuitem', { name: '改名' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: '编辑正文' })).toBeNull();
  });
});
