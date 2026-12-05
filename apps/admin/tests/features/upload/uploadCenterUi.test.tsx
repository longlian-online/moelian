import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { domLayout, LazyMotion } from 'motion/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import { MangaWorkbenchGrid } from '@/features/upload/MangaWorkbenchGrid';
import { NovelDraftPreviewDialog } from '@/features/upload/NovelDraftPreviewDialog';
import type { PreparedImportChapter, UploadTask } from '@/features/upload/types';
import { useUploadCenterStore } from '@/features/upload/upload-center.store';
import { UploadCapsule } from '@/features/upload/UploadCapsule';
import { UploadCenterDrawer } from '@/features/upload/UploadCenterDrawer';
import { UploadCompletionBar } from '@/features/upload/UploadCompletionBar';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import { ContentType, NOVEL_INDEX_FILENAME, PublishStatus } from '@moelian/contracts/common';

import { jsonResponse } from '../auth/auth-test-helpers';
import { resolveRequestUrl } from '../works/works-test-helpers';

const NINE_WORDS_RE = /共 9 字/;
const PUBLISH_BATCH_BUTTON_RE = /立即发布本批/;

const renderWithProviders = (node: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <LazyMotion features={domLayout} strict>
        {node}
        <ConfirmDialog />
      </LazyMotion>
    </QueryClientProvider>,
  );

const createSampleCompletedTask = (workStatus: PublishStatus): UploadTask => ({
  id: 'task-completed-1',
  work: {
    workId: 21,
    workTitle: '月光编年史',
    contentType: ContentType.Novel,
    workStatus,
  },
  mode: 'batch',
  replaceTarget: null,
  status: 'completed',
  phase: '全部章节上传并校验完成，可立即发布',
  error: '',
  progress: 2,
  total: 2,
  prepared: true,
  chapters: [
    {
      clientId: 'c1',
      title: '第一章 序幕',
      sourceName: 'ch1.docx',
      sourceHash: 'h1',
      completed: true,
      chapterId: 101,
      wordCount: 3200,
      files: [],
    },
    {
      clientId: 'c2',
      title: '第二章 黎明',
      sourceName: 'ch2.docx',
      sourceHash: 'h2',
      completed: true,
      chapterId: 102,
      wordCount: 2800,
      files: [],
    },
  ],
  fileStates: {},
  recovery: null,
  ignoredCount: 0,
  createdAt: 1_700_000_000_000,
});

const seedTask = (task: UploadTask): void => {
  act(() => {
    useUploadCenterStore.setState((state) => ({
      tasks: { ...state.tasks, [task.id]: task },
      taskOrder: [task.id, ...state.taskOrder.filter((id) => id !== task.id)],
      activeTaskId: task.id,
    }));
  });
};

beforeEach(() => {
  queryClient.clear();
  useConfirmStore.getState().reset();
  useUploadCenterStore.getState().resetForTest();
});

afterEach(async () => {
  cleanup();
  await queryClient.cancelQueries();
  queryClient.clear();
  useConfirmStore.getState().reset();
  useUploadCenterStore.getState().resetForTest();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('UploadCapsule & UploadCenterDrawer', () => {
  it('胶囊在空闲、传输排队与待发布状态间流转，抽屉支持标准态与理图台模式切换', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => jsonResponse({}, 404)),
    );
    renderWithProviders(
      <>
        <UploadCapsule />
        <UploadCenterDrawer />
      </>,
    );

    const capsule = screen.getByTestId('upload-capsule');
    expect(capsule.getAttribute('data-mode')).toBe('idle');
    expect(capsule.textContent).toContain('上传中心');

    seedTask({
      ...createSampleCompletedTask(PublishStatus.Draft),
      id: 'uploading-task',
      status: 'uploading',
      progress: 1,
      total: 2,
      chapters: [
        {
          clientId: 'c1',
          title: '第一话',
          sourceName: '',
          sourceHash: '',
          files: [
            { sourceName: '1.png', blob: null, size: 100, hash: 'a', sourceHash: 'a' },
            { sourceName: '2.png', blob: null, size: 100, hash: 'b', sourceHash: 'b' },
          ],
        },
      ],
      work: {
        workId: 1,
        workTitle: '测试漫画',
        contentType: ContentType.Manga,
        workStatus: PublishStatus.Draft,
      },
      fileStates: {
        'c1:000001.webp': { state: 'Uploaded', progress: 100 },
        'c1:000002.webp': { state: 'Uploading', progress: 50 },
      },
    });
    seedTask({
      ...createSampleCompletedTask(PublishStatus.Draft),
      id: 'queued-task',
      status: 'queued-upload',
    });

    expect(capsule.getAttribute('data-mode')).toBe('active');
    expect(capsule.textContent).toContain('75%');
    expect(capsule.textContent).toContain('+1 排队');

    act(() => {
      useUploadCenterStore.setState({
        tasks: { done: createSampleCompletedTask(PublishStatus.Draft) },
        taskOrder: ['done'],
        activeTaskId: null,
      });
    });

    expect(capsule.getAttribute('data-mode')).toBe('attention');
    expect(capsule.textContent).toContain('待发布 2 话');

    await user.click(capsule);
    const drawer = await screen.findByTestId('upload-center-drawer');
    expect(drawer.getAttribute('data-drawer-mode')).toBe('standard');
    expect(drawer.textContent).toContain('标准抽屉视图');

    await user.click(screen.getByRole('button', { name: '展开理图台' }));
    expect(drawer.getAttribute('data-drawer-mode')).toBe('workbench');
    expect(drawer.textContent).toContain('理图台宽幅视图');

    await user.click(screen.getByRole('button', { name: '收起为标准宽度' }));
    expect(drawer.getAttribute('data-drawer-mode')).toBe('standard');
  });

  it('单章草稿与锁定页卡不污染卡片 aria-disabled，预览按钮保持可用', async () => {
    seedTask({
      ...createSampleCompletedTask(PublishStatus.Draft),
      id: 'single-manga-review',
      status: 'review',
      prepared: true,
      work: {
        workId: 2,
        workTitle: '单章漫画',
        contentType: ContentType.Manga,
        workStatus: PublishStatus.Draft,
      },
      chapters: [
        {
          clientId: 'c-single',
          title: '第一话',
          sourceName: '',
          sourceHash: '',
          files: [
            {
              sourceName: '01.png',
              blob: new Blob(['img'], { type: 'image/webp' }),
              previewUrl: 'blob:test-single-1',
              size: 128,
              hash: 'h1',
              sourceHash: 's1',
            },
          ],
        },
      ],
    });
    act(() => {
      useUploadCenterStore.setState({ drawerOpen: true, activeTaskId: 'single-manga-review' });
    });

    renderWithProviders(<UploadCenterDrawer />);

    const chapterCard = await screen.findByTestId('upload-chapter-card-1');
    const pageCard = await screen.findByTestId('manga-page-card-1');
    expect(chapterCard.getAttribute('aria-disabled')).toBeNull();
    expect(chapterCard.getAttribute('role')).toBeNull();
    expect(pageCard.getAttribute('aria-disabled')).toBeNull();
    expect(screen.getByRole('button', { name: '预览第 1 页' })).toBeTruthy();
  });
});

describe('MangaWorkbenchGrid & NovelDraftPreviewDialog', () => {
  it('漫画理图台支持移至页序、删页、打开 Lightbox，并在不可修改态隐藏替换按钮', async () => {
    const user = userEvent.setup();
    const onReorderPages = vi.fn<(from: number, to: number) => void>();
    const onRemovePage = vi.fn<(pageIndex: number) => void>();
    const chapter: PreparedImportChapter = {
      clientId: 'ch-grid',
      title: '第一话',
      sourceName: 'ch1',
      sourceHash: '',
      files: [
        {
          sourceName: 'ch1/01.png',
          blob: new Blob(['a'], { type: 'image/webp' }),
          previewUrl: 'blob:page-1',
          size: 100,
          hash: 'h1',
          sourceHash: 's1',
        },
        {
          sourceName: 'ch1/02.png',
          blob: new Blob(['b'], { type: 'image/webp' }),
          previewUrl: 'blob:page-2',
          size: 100,
          hash: 'h2',
          sourceHash: 's2',
        },
        {
          sourceName: 'ch1/03.png',
          blob: new Blob(['c'], { type: 'image/webp' }),
          previewUrl: 'blob:page-3',
          size: 100,
          hash: 'h3',
          sourceHash: 's3',
        },
      ],
    };

    const { rerender } = renderWithProviders(
      <MangaWorkbenchGrid
        canMutateFiles
        chapter={chapter}
        fileStates={{}}
        isOrderLocked={false}
        isWorkbench
        onRemovePage={onRemovePage}
        onReorderPages={onReorderPages}
        onReplacePage={vi.fn<() => void>()}
        onRetryProcessing={vi.fn<() => void>()}
        onRetryUpload={vi.fn<() => void>()}
      />,
    );

    await user.click(screen.getByRole('button', { name: '将第 1 页跳转到指定页序' }));
    const jumpInput = screen.getByLabelText('将第 1 页移至页码');
    await user.clear(jumpInput);
    await user.type(jumpInput, '3{Enter}');
    expect(onReorderPages).toHaveBeenCalledWith(0, 2);

    await user.click(screen.getByRole('button', { name: '删除第 2 页' }));
    expect(onRemovePage).toHaveBeenCalledWith(1);

    await user.click(screen.getByRole('button', { name: '预览第 1 页' }));
    expect(await screen.findByTestId('lightbox-counter')).toBeTruthy();
    expect(screen.getByTestId('lightbox-counter').textContent).toBe('1 / 3');

    rerender(
      <QueryClientProvider client={queryClient}>
        <LazyMotion features={domLayout} strict>
          <MangaWorkbenchGrid
            canMutateFiles={false}
            chapter={chapter}
            fileStates={{}}
            isOrderLocked
            isWorkbench
            onRemovePage={onRemovePage}
            onReorderPages={onReorderPages}
            onReplacePage={vi.fn<() => void>()}
            onRetryProcessing={vi.fn<() => void>()}
            onRetryUpload={vi.fn<() => void>()}
          />
          <ConfirmDialog />
        </LazyMotion>
      </QueryClientProvider>,
    );

    expect(screen.queryByRole('button', { name: '替换第 1 页' })).toBeNull();
    expect(screen.queryByRole('button', { name: '删除第 1 页' })).toBeNull();
  });

  it('NovelDraftPreviewDialog 渲染 index.json 正文段落、插图预览与准确去空白字数', async () => {
    const indexBlob = new Blob(
      [
        JSON.stringify([
          { type: 'text', content: '月光洒在石板路上。' },
          { type: 'img', url: 'placeholder_1' },
        ]),
      ],
      { type: 'application/json' },
    );
    const chapter: PreparedImportChapter = {
      clientId: 'novel-1',
      title: '序章 启程',
      sourceName: '序章.docx',
      sourceHash: 's-novel',
      wordCount: 9,
      files: [
        {
          sourceName: NOVEL_INDEX_FILENAME,
          blob: indexBlob,
          previewUrl: null,
          size: indexBlob.size,
          hash: 'idx-hash',
          sourceHash: 's-novel',
        },
        {
          sourceName: 'placeholder_1.png',
          blob: new Blob(['png'], { type: 'image/png' }),
          previewUrl: 'blob:novel-img-1',
          size: 3,
          hash: 'img-hash',
          sourceHash: 's-novel',
        },
      ],
    };

    renderWithProviders(
      <NovelDraftPreviewDialog chapter={chapter} isOpen onOpenChange={vi.fn<() => void>()} />,
    );

    expect(await screen.findByText('月光洒在石板路上。')).toBeTruthy();
    expect(screen.getByText(NINE_WORDS_RE)).toBeTruthy();
    const img = screen.getByRole('img', { name: '正文插图 placeholder_1' });
    expect(img.getAttribute('src')).toBe('blob:novel-img-1');
  });
});

describe('UploadCompletionBar', () => {
  it('草稿作品默认勾选同时上架并携带 publishWork: true 提交发布', async () => {
    const user = userEvent.setup();
    const requestBodies: Array<unknown> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/works/21/chapters/status')) {
          if (typeof init?.body === 'string') {
            requestBodies.push(JSON.parse(init.body));
          }
          return jsonResponse({
            affectedCount: 2,
            skippedCount: 0,
            workAutoUnpublished: false,
            workStatus: PublishStatus.Published,
            lastChapterPublishedAt: '2026-12-06T02:00:00.000Z',
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    const task = createSampleCompletedTask(PublishStatus.Draft);
    seedTask(task);

    renderWithProviders(<UploadCompletionBar task={task} />);

    const publishWorkCheckbox = screen.getByRole('checkbox', { name: '同时上架《月光编年史》' });
    expect(publishWorkCheckbox instanceof HTMLInputElement && publishWorkCheckbox.checked).toBe(
      true,
    );

    await user.click(screen.getByRole('button', { name: '立即发布本批 2 话' }));

    await waitFor(() => {
      expect(requestBodies).toHaveLength(1);
    });
    expect(requestBodies[0]).toEqual({
      chapterIds: [101, 102],
      status: PublishStatus.Published,
      publishWork: true,
    });
    expect(
      useUploadCenterStore
        .getState()
        .tasks[task.id]?.chapters.every((chapter) => chapter.published),
    ).toBe(true);
    expect(useUploadCenterStore.getState().tasks[task.id]?.work.workStatus).toBe(
      PublishStatus.Published,
    );
  });

  it('已上架作品不显示同时上架勾选项，提交时 publishWork 为 false', async () => {
    const user = userEvent.setup();
    const requestBodies: Array<unknown> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/works/21/chapters/status')) {
          if (typeof init?.body === 'string') {
            requestBodies.push(JSON.parse(init.body));
          }
          return jsonResponse({
            affectedCount: 2,
            skippedCount: 0,
            workAutoUnpublished: false,
            workStatus: PublishStatus.Published,
            lastChapterPublishedAt: '2026-12-06T02:00:00.000Z',
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    const task = createSampleCompletedTask(PublishStatus.Published);
    seedTask(task);

    renderWithProviders(<UploadCompletionBar task={task} />);

    expect(screen.queryByRole('checkbox', { name: '同时上架《月光编年史》' })).toBeNull();

    await user.click(screen.getByRole('button', { name: '立即发布本批 2 话' }));

    await waitFor(() => {
      expect(requestBodies).toHaveLength(1);
    });
    expect(requestBodies[0]).toEqual({
      chapterIds: [101, 102],
      status: PublishStatus.Published,
      publishWork: false,
    });
  });

  it('替换已发布章节完成后直接显示已同步上线，不展示无效的一键发布按钮与待发布胶囊', () => {
    const replacedPublishedTask: UploadTask = {
      ...createSampleCompletedTask(PublishStatus.Published),
      id: 'task-replace-published',
      mode: 'replace',
      replaceTarget: { id: 101, title: '第一章 序幕', status: PublishStatus.Published },
      chapters: [
        {
          clientId: 'c-replace',
          title: '第一章 序幕',
          sourceName: 'ch1.docx',
          sourceHash: 'h1',
          completed: true,
          published: true,
          chapterId: 101,
          wordCount: 3200,
          files: [],
        },
      ],
    };
    seedTask(replacedPublishedTask);

    renderWithProviders(
      <>
        <UploadCapsule />
        <UploadCompletionBar task={replacedPublishedTask} />
      </>,
    );

    expect(screen.getByText('章节内容已替换并同步上线')).toBeTruthy();
    expect(screen.queryByRole('button', { name: PUBLISH_BATCH_BUTTON_RE })).toBeNull();
    expect(screen.getByTestId('upload-capsule').getAttribute('data-mode')).toBe('idle');
  });
});
