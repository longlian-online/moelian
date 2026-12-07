import { toast } from '@heroui/react';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { domLayout, LazyMotion } from 'motion/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import { willChaptersActionUnpublishWork } from '@/features/chapters/chapter-guards';
import { WorkChaptersTab } from '@/features/chapters/WorkChaptersTab';
import { useUploadDialogStore } from '@/features/upload/upload-dialog.store';
import { DEFAULT_WORK_STUDIO_SEARCH } from '@/features/works/work-search-params';
import type { WorkStudioSearch } from '@/features/works/work-search-params';
import { orpc } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import type {
  AdminChapterListItem,
  AdminStagingUnitListItem,
  AdminWorkDetail,
} from '@moelian/contracts/admin';
import {
  ContentType,
  PublishStatus,
  SortOrder,
  StagingUnitStatus,
} from '@moelian/contracts/common';

import { jsonResponse, orpcErrorResponse } from '../auth/auth-test-helpers';
import { createSampleWorkDetail, resolveRequestUrl } from '../works/works-test-helpers';

const createChapterItem = (
  overrides: Partial<AdminChapterListItem> = {},
): AdminChapterListItem => ({
  id: 101,
  workId: 28,
  title: '第一话',
  sortOrder: 1,
  pageCount: 24,
  wordCount: null,
  status: PublishStatus.Draft,
  publishedAt: null,
  productReady: true,
  viewCount: 120,
  uploaderId: 1,
  createdAt: '2026-12-05T10:00:00.000Z',
  updatedAt: '2026-12-05T10:00:00.000Z',
  ...overrides,
});

interface HarnessProps {
  readonly work: AdminWorkDetail;
  readonly initialSearch?: WorkStudioSearch;
  readonly onSearchSpy?: (next: WorkStudioSearch) => void;
  readonly onRequestUpload?: () => void;
  readonly onReplaceChapter?: (chapter: AdminChapterListItem) => void;
  readonly onWorkPublished?: () => void;
}

const NOOP_UPLOAD = (): void => undefined;
const DOWNGRADE_WARNING_RE = /转为草稿（从主站下架）/;

const ChaptersTabHarness = ({
  work,
  initialSearch = DEFAULT_WORK_STUDIO_SEARCH,
  onSearchSpy,
  onRequestUpload = NOOP_UPLOAD,
  onReplaceChapter,
  onWorkPublished,
}: HarnessProps) => {
  const [search, setSearch] = useState<WorkStudioSearch>(initialSearch);
  return (
    <QueryClientProvider client={queryClient}>
      <LazyMotion features={domLayout} strict>
        <WorkChaptersTab
          search={search}
          work={work}
          onReplaceChapter={
            onReplaceChapter ??
            ((chapter) => {
              useUploadDialogStore.getState().openForWork({
                workId: work.id,
                workTitle: work.title,
                contentType: work.contentType,
                workStatus: work.status,
                replaceChapter: { id: chapter.id, title: chapter.title, status: chapter.status },
              });
            })
          }
          onRequestUpload={onRequestUpload}
          onSearchChange={(next) => {
            setSearch(next);
            onSearchSpy?.(next);
          }}
          onWorkPublished={onWorkPublished}
        />
        <ConfirmDialog />
      </LazyMotion>
    </QueryClientProvider>
  );
};

beforeEach(() => {
  queryClient.clear();
  useConfirmStore.getState().reset();
  useUploadDialogStore.getState().close();
});

afterEach(async () => {
  cleanup();
  await queryClient.cancelQueries();
  queryClient.clear();
  useConfirmStore.getState().reset();
  useUploadDialogStore.getState().close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('chapter-guards 末章降级预检', () => {
  it('按未筛选的单作 publishedChapterCount 精准判定末章降级', () => {
    expect(
      willChaptersActionUnpublishWork({
        workStatus: PublishStatus.Published,
        workPublishedChapterCount: 1,
        targetChapters: [{ status: PublishStatus.Published }],
      }),
    ).toBe(true);

    expect(
      willChaptersActionUnpublishWork({
        workStatus: PublishStatus.Published,
        workPublishedChapterCount: 2,
        targetChapters: [{ status: PublishStatus.Published }],
      }),
    ).toBe(false);

    expect(
      willChaptersActionUnpublishWork({
        workStatus: PublishStatus.Draft,
        workPublishedChapterCount: 1,
        targetChapters: [{ status: PublishStatus.Published }],
      }),
    ).toBe(false);
  });
});

describe('WorkChaptersTab', () => {
  it('默认倒序加载章节并支持正倒序切换与筛选同步', async () => {
    const user = userEvent.setup();
    const requestedUrls: Array<string> = [];
    const onSearchSpy = vi.fn<(next: WorkStudioSearch) => void>();
    const work = createSampleWorkDetail({
      id: 28,
      title: '星海漫游',
      totalChapterCount: 2,
      publishedChapterCount: 1,
      readyDraftChapterCount: 1,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) => {
        const url = resolveRequestUrl(input);
        requestedUrls.push(url);
        if (url.includes('/admin/staging-units')) {
          return jsonResponse({ items: [], total: 0 });
        }
        if (url.includes('/admin/works/28/chapters')) {
          const isAsc = url.includes('order=asc');
          const c1 = createChapterItem({
            id: 1,
            title: '第一话 启程',
            sortOrder: 1,
            status: PublishStatus.Published,
            publishedAt: '2026-12-05T10:00:00.000Z',
          });
          const c2 = createChapterItem({
            id: 2,
            title: '第二话 航行',
            sortOrder: 2,
            status: PublishStatus.Draft,
          });
          return jsonResponse({ items: isAsc ? [c1, c2] : [c2, c1], total: 2 });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<ChaptersTabHarness work={work} onSearchSpy={onSearchSpy} />);

    await screen.findByText('第二话 航行');
    expect(requestedUrls[0]).toContain('order=desc');

    await user.click(screen.getByRole('button', { name: '最新在前' }));
    await waitFor(() => {
      expect(onSearchSpy).toHaveBeenCalledWith(expect.objectContaining({ order: SortOrder.asc }));
    });
    expect(requestedUrls.some((url) => url.includes('order=asc'))).toBe(true);
  });

  it('多选章节唤起底部浮条，批量发布后失效缓存并触发点亮', async () => {
    const user = userEvent.setup();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const requestBodies: Array<unknown> = [];
    const work = createSampleWorkDetail({
      id: 28,
      title: '星海漫游',
      totalChapterCount: 2,
      publishedChapterCount: 0,
      readyDraftChapterCount: 2,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/staging-units')) {
          return jsonResponse({ items: [], total: 0 });
        }
        if (url.includes('/admin/works/28/chapters/status')) {
          if (typeof init?.body === 'string') {
            requestBodies.push(JSON.parse(init.body));
          }
          return jsonResponse({
            affectedCount: 2,
            skippedCount: 0,
            workAutoUnpublished: false,
            workStatus: PublishStatus.Draft,
            lastChapterPublishedAt: '2026-12-06T01:00:00.000Z',
          });
        }
        if (url.includes('/admin/works/28/chapters')) {
          return jsonResponse({
            items: [
              createChapterItem({ id: 201, title: '第一话', sortOrder: 1 }),
              createChapterItem({ id: 202, title: '第二话', sortOrder: 2 }),
            ],
            total: 2,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<ChaptersTabHarness work={work} />);

    await screen.findByText('第一话');
    expect(screen.queryByTestId('chapter-batch-bar')).toBeNull();

    await user.click(screen.getByRole('checkbox', { name: '选择章节 第一话' }));
    await user.click(screen.getByRole('checkbox', { name: '选择章节 第二话' }));

    const batchBar = await screen.findByTestId('chapter-batch-bar');
    expect(batchBar.textContent).toContain('2');

    await user.click(screen.getByRole('button', { name: '批量发布' }));

    await waitFor(() => {
      expect(requestBodies).toHaveLength(1);
    });
    expect(requestBodies[0]).toEqual({
      chapterIds: [201, 202],
      status: PublishStatus.Published,
    });

    const invalidated = invalidateSpy.mock.calls.map(([filters]) =>
      JSON.stringify(filters?.queryKey),
    );
    expect(invalidated).toContain(
      JSON.stringify(orpc.admin.works.get.key({ input: { params: { id: 28 } } })),
    );
    expect(invalidated).toContain(JSON.stringify(orpc.admin.analytics.pulse.key()));
  });

  it('筛选态下下架或删除已上架作品的最后已发布章节弹出末章降级 danger 确认并失效 works.get', async () => {
    const user = userEvent.setup();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const deleteBodies: Array<unknown> = [];
    const warningSpy = vi.spyOn(toast, 'warning');
    const work = createSampleWorkDetail({
      id: 28,
      title: '玫瑰誓约',
      status: PublishStatus.Published,
      totalChapterCount: 3,
      publishedChapterCount: 1,
      readyDraftChapterCount: 2,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/staging-units')) {
          return jsonResponse({ items: [], total: 0 });
        }
        if (url.includes('/admin/works/28/chapters/status')) {
          return jsonResponse({
            affectedCount: 1,
            skippedCount: 0,
            workAutoUnpublished: true,
            workStatus: PublishStatus.Draft,
            lastChapterPublishedAt: null,
          });
        }
        if (url.includes('/admin/works/28/chapters/batch-delete')) {
          if (typeof init?.body === 'string') {
            deleteBodies.push(JSON.parse(init.body));
          }
          return jsonResponse({
            deletedCount: 1,
            workAutoUnpublished: true,
            workStatus: PublishStatus.Draft,
            lastChapterPublishedAt: null,
          });
        }
        if (url.includes('/admin/works/28/chapters')) {
          return jsonResponse({
            items: [
              createChapterItem({
                id: 301,
                title: '唯一已发布话',
                sortOrder: 1,
                status: PublishStatus.Published,
                publishedAt: '2026-12-05T12:00:00.000Z',
              }),
            ],
            total: 1,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(
      <ChaptersTabHarness
        initialSearch={{
          ...DEFAULT_WORK_STUDIO_SEARCH,
          q: '唯一',
          status: PublishStatus.Published,
        }}
        work={work}
      />,
    );

    await screen.findByText('唯一已发布话');

    await user.click(screen.getByRole('button', { name: '下架 唯一已发布话' }));
    expect(await screen.findByText(DOWNGRADE_WARNING_RE)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '确认下架并转为草稿' }));

    await waitFor(() => {
      const invalidated = invalidateSpy.mock.calls.map(([filters]) =>
        JSON.stringify(filters?.queryKey),
      );
      expect(invalidated).toContain(
        JSON.stringify(orpc.admin.works.get.key({ input: { params: { id: 28 } } })),
      );
    });

    await user.click(screen.getByRole('button', { name: '更多操作 唯一已发布话' }));
    await user.click(await screen.findByRole('menuitem', { name: '删除' }));
    expect(await screen.findByText(DOWNGRADE_WARNING_RE)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '确认删除并转为草稿' }));

    await waitFor(() => {
      expect(deleteBodies).toEqual([{ chapterIds: [301] }]);
    });
    expect(warningSpy).toHaveBeenCalledWith(expect.stringContaining('已自动转为草稿'));
  });

  it('独立排章模式提交全量升序 chapterIds，并在 409 CHAPTER_ORDER_STALE 时给出刷新警告', async () => {
    const user = userEvent.setup();
    const warningSpy = vi.spyOn(toast, 'warning');
    const submittedBodies: Array<unknown> = [];
    let reorderCalls = 0;

    const work = createSampleWorkDetail({
      id: 28,
      title: '排章测试',
      totalChapterCount: 2,
      publishedChapterCount: 2,
      readyDraftChapterCount: 0,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/staging-units')) {
          return jsonResponse({ items: [], total: 0 });
        }
        if (url.includes('/admin/works/28/chapters/reorder')) {
          reorderCalls += 1;
          if (typeof init?.body === 'string') {
            submittedBodies.push(JSON.parse(init.body));
          }
          if (reorderCalls === 1) {
            return orpcErrorResponse('CHAPTER_ORDER_STALE');
          }
          return new Response(null, { status: 204 });
        }
        if (url.includes('/admin/works/28/chapters')) {
          return jsonResponse({
            items: [
              createChapterItem({ id: 10, title: '第一章', sortOrder: 1 }),
              createChapterItem({ id: 20, title: '第二章', sortOrder: 2 }),
            ],
            total: 2,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<ChaptersTabHarness work={work} />);
    await screen.findByText('第一章');

    await user.click(screen.getByRole('button', { name: '调整顺序' }));
    await screen.findByTestId('chapter-reorder-panel');

    await user.click(screen.getByRole('button', { name: '置顶 第二章' }));
    await user.click(screen.getByRole('button', { name: '保存顺序' }));

    await waitFor(() => {
      expect(submittedBodies).toHaveLength(1);
    });
    expect(submittedBodies[0]).toEqual({ chapterIds: [20, 10] });
    expect(warningSpy).toHaveBeenCalledWith(expect.stringContaining('章节列表已变更'));
  });

  it('单话改名处理 CHAPTER_TITLE_CONFLICT 与 CHAPTER_UPLOADING 错误提示', async () => {
    const user = userEvent.setup();
    let patchCount = 0;
    const work = createSampleWorkDetail({
      id: 28,
      totalChapterCount: 1,
      publishedChapterCount: 0,
      readyDraftChapterCount: 1,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/staging-units')) {
          return jsonResponse({ items: [], total: 0 });
        }
        if (url.includes('/admin/chapters/501') && init?.method === 'PATCH') {
          patchCount += 1;
          return orpcErrorResponse(
            patchCount === 1 ? 'CHAPTER_TITLE_CONFLICT' : 'CHAPTER_UPLOADING',
          );
        }
        if (url.includes('/admin/works/28/chapters')) {
          return jsonResponse({
            items: [createChapterItem({ id: 501, title: '原名称' })],
            total: 1,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<ChaptersTabHarness work={work} />);
    await screen.findByText('原名称');

    await user.click(screen.getByRole('button', { name: '更多操作 原名称' }));
    await user.click(await screen.findByRole('menuitem', { name: '改名' }));
    const input = await screen.findByRole('textbox', { name: '章节标题' });
    await user.clear(input);
    await user.type(input, '重名标题');
    await user.click(screen.getByRole('button', { name: '保存标题' }));

    expect(await screen.findByText('章节标题重复')).toBeTruthy();

    await user.clear(input);
    await user.type(input, '上传中标题');
    await user.click(screen.getByRole('button', { name: '保存标题' }));

    expect(await screen.findByText('章节正在上传中')).toBeTruthy();
  });

  it('支持漫画与小说草稿预览、409 RESOURCE_NOT_READY 提示及单话替换入口接线', async () => {
    const user = userEvent.setup();
    const warningSpy = vi.spyOn(toast, 'warning');
    const work = createSampleWorkDetail({
      id: 28,
      title: '白夜小说',
      contentType: ContentType.Novel,
      totalChapterCount: 2,
      publishedChapterCount: 0,
      readyDraftChapterCount: 1,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/staging-units')) {
          return jsonResponse({ items: [], total: 0 });
        }
        if (url.includes('/admin/chapters/601/preview')) {
          return jsonResponse({
            chapterId: 601,
            workId: 28,
            title: '草稿序章',
            contentType: ContentType.Novel,
            wordCount: 1234,
            blocks: [{ type: 'text', content: '这是草稿正文第一段' }],
          });
        }
        if (url.includes('/admin/chapters/602/preview')) {
          return orpcErrorResponse('RESOURCE_NOT_READY');
        }
        if (url.includes('/admin/works/28/chapters')) {
          return jsonResponse({
            items: [
              createChapterItem({
                id: 601,
                title: '草稿序章',
                pageCount: null,
                wordCount: 1234,
                productReady: true,
              }),
              createChapterItem({
                id: 602,
                title: '未就绪章',
                pageCount: null,
                wordCount: null,
                productReady: false,
              }),
            ],
            total: 2,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<ChaptersTabHarness work={work} />);
    await screen.findByText('草稿序章');
    expect(screen.getByText('1,234 字')).toBeTruthy();
    expect(screen.getByText('未统计')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '预览 草稿序章' }));
    const previewModal = await screen.findByTestId('novel-chapter-preview-modal');
    expect(previewModal.textContent).toContain('共 1,234 字');
    expect(previewModal.textContent).toContain('这是草稿正文第一段');
    await user.click(screen.getByRole('button', { name: '关闭预览' }));

    await user.click(screen.getByRole('button', { name: '预览 未就绪章' }));
    await waitFor(() => {
      expect(warningSpy).toHaveBeenCalledWith('该章节资源尚未就绪，暂无法执行此操作');
    });

    await user.click(screen.getByRole('button', { name: '更多操作 草稿序章' }));
    await user.click(await screen.findByRole('menuitem', { name: '替换内容' }));
    const dialogState = useUploadDialogStore.getState();
    expect(dialogState.isOpen).toBe(true);
    expect(dialogState.context).toEqual({
      mode: 'work',
      workId: 28,
      workTitle: work.title,
      contentType: ContentType.Novel,
      workStatus: work.status,
      replaceChapter: {
        id: 601,
        title: '草稿序章',
        status: PublishStatus.Draft,
      },
    });
  });

  it('草稿作品点击全部发布弹出同步上架确认，提交 publishAll 并回调 onWorkPublished', async () => {
    const user = userEvent.setup();
    const publishAllBodies: Array<unknown> = [];
    const onWorkPublished = vi.fn<() => void>();
    const work = createSampleWorkDetail({
      id: 28,
      title: '晨星传',
      status: PublishStatus.Draft,
      totalChapterCount: 2,
      publishedChapterCount: 0,
      readyDraftChapterCount: 2,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/staging-units')) {
          return jsonResponse({ items: [], total: 0 });
        }
        if (url.includes('/admin/works/28/chapters/publish-all')) {
          if (typeof init?.body === 'string') {
            publishAllBodies.push(JSON.parse(init.body));
          }
          return jsonResponse({
            affectedCount: 2,
            skippedCount: 0,
            workAutoUnpublished: false,
            workStatus: PublishStatus.Published,
            lastChapterPublishedAt: '2026-12-06T03:00:00.000Z',
          });
        }
        if (url.includes('/admin/works/28/chapters')) {
          return jsonResponse({
            items: [
              createChapterItem({ id: 801, title: '第一话', sortOrder: 1 }),
              createChapterItem({ id: 802, title: '第二话', sortOrder: 2 }),
            ],
            total: 2,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<ChaptersTabHarness work={work} onWorkPublished={onWorkPublished} />);
    await screen.findByText('第一话');

    await user.click(screen.getByRole('button', { name: '全部发布' }));
    expect(await screen.findByText('全部发布并同步上架作品？')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '全部发布并上架' }));

    await waitFor(() => {
      expect(publishAllBodies).toEqual([{ publishWork: true }]);
    });
    expect(onWorkPublished).toHaveBeenCalledTimes(1);
  });

  it('漫画草稿后台预览唤起共用 Lightbox 并开启虚拟缩略图条', async () => {
    const user = userEvent.setup();
    const work = createSampleWorkDetail({
      id: 28,
      title: '漫画测试作',
      contentType: ContentType.Manga,
      totalChapterCount: 1,
      publishedChapterCount: 0,
      readyDraftChapterCount: 1,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/staging-units')) {
          return jsonResponse({ items: [], total: 0 });
        }
        if (url.includes('/admin/chapters/701/preview')) {
          return jsonResponse({
            chapterId: 701,
            workId: 28,
            title: '漫画草稿第一话',
            contentType: ContentType.Manga,
            pageCount: 2,
            urls: [
              'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"/>',
              'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"/>',
            ],
          });
        }
        if (url.includes('/admin/works/28/chapters')) {
          return jsonResponse({
            items: [createChapterItem({ id: 701, title: '漫画草稿第一话', pageCount: 2 })],
            total: 1,
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(<ChaptersTabHarness work={work} />);
    await screen.findByText('漫画草稿第一话');

    await user.click(screen.getByRole('button', { name: '预览 漫画草稿第一话' }));
    expect(await screen.findByTestId('lightbox-counter')).toBeTruthy();
    expect(screen.getByTestId('lightbox-counter').textContent).toBe('1 / 2');
    expect(screen.getByTestId('lightbox-virtual-thumbnails')).toBeTruthy();
  });

  it('挂载 WorkStagingSection 展示单作待整理暂存条、展开深链 /staging?unitId=... 与原地批量转正', async () => {
    const user = userEvent.setup();
    vi.spyOn(toast, 'success').mockImplementation(() => '');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const onWorkPublished = vi.fn<() => void>();
    const unit1Id = '0195f400-0000-7000-8000-000000000001';
    const unit2Id = '0195f400-0000-7000-8000-000000000002';

    const stagingUnits: ReadonlyArray<AdminStagingUnitListItem> = [
      {
        id: unit1Id,
        batchKey: null,
        sourceBundleName: 'ch1.zip',
        uploaderId: 1,
        uploaderName: '编辑小莲',
        contentType: ContentType.Manga,
        status: StagingUnitStatus.Ready,
        workId: 28,
        workTitle: '晨星传',
        targetChapterId: null,
        promotedChapterId: null,
        title: '第1话',
        sortHint: 0,
        suggestedMeta: null,
        fileCount: 12,
        keptCount: 12,
        flaggedCount: 1,
        totalSize: 512_000,
        pageCount: 12,
        wordCount: null,
        version: 1,
        expiresAt: '2026-12-20T00:00:00.000Z',
        createdAt: '2026-12-08T01:00:00.000Z',
        updatedAt: '2026-12-08T01:00:00.000Z',
        previewUrl: null,
      },
      {
        id: unit2Id,
        batchKey: null,
        sourceBundleName: 'ch2.zip',
        uploaderId: 1,
        uploaderName: '编辑小莲',
        contentType: ContentType.Manga,
        status: StagingUnitStatus.Ready,
        workId: 28,
        workTitle: '晨星传',
        targetChapterId: null,
        promotedChapterId: null,
        title: '第2话',
        sortHint: 1,
        suggestedMeta: null,
        fileCount: 14,
        keptCount: 14,
        flaggedCount: 0,
        totalSize: 600_000,
        pageCount: 14,
        wordCount: null,
        version: 1,
        expiresAt: '2026-12-20T00:00:00.000Z',
        createdAt: '2026-12-08T01:01:00.000Z',
        updatedAt: '2026-12-08T01:01:00.000Z',
        previewUrl: null,
      },
    ];

    let batchPromoteCalled = false;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/staging-units/batch-promote') && init?.method === 'POST') {
          batchPromoteCalled = true;
          return jsonResponse({
            workId: 28,
            workStatus: PublishStatus.Published,
            workAutoUnpublished: false,
            lastChapterPublishedAt: '2026-12-08T01:25:00.000Z',
            promoted: [
              { unitId: unit1Id, chapterId: 901, title: '第1话', pageCount: 12, wordCount: null },
              { unitId: unit2Id, chapterId: 902, title: '第2话', pageCount: 14, wordCount: null },
            ],
          });
        }
        if (url.includes('/admin/staging-units')) {
          return jsonResponse({ items: stagingUnits, total: stagingUnits.length });
        }
        if (url.includes('/admin/works/28/chapters')) {
          return jsonResponse({ items: [], total: 0 });
        }
        return jsonResponse({}, 404);
      }),
    );

    const work = createSampleWorkDetail({
      id: 28,
      title: '晨星传',
      status: PublishStatus.Draft,
      totalChapterCount: 0,
      publishedChapterCount: 0,
      readyDraftChapterCount: 0,
    });

    const rootRoute = createRootRoute({ component: () => <Outlet /> });
    const workRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: '/',
      component: () => <ChaptersTabHarness work={work} onWorkPublished={onWorkPublished} />,
    });
    const stagingRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: '/staging',
      component: () => <div>收稿整理台</div>,
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([workRoute, stagingRoute]),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });

    render(<RouterProvider router={router} />);

    const banner = await screen.findByTestId('work-staging-banner');
    expect(banner.textContent).toContain('待整理暂存（2 话就绪）');

    await user.click(within(banner).getByRole('button', { name: '展开清单' }));
    const list = await screen.findByTestId('work-staging-list');
    const unit1Row = within(list).getByTestId(`work-staging-item-${unit1Id}`);
    const stagingLink = within(unit1Row).getByRole('link', { name: '前往收稿台整理' });
    expect(stagingLink.getAttribute('href')).toBe(`/staging?unitId=${unit1Id}`);

    await user.click(within(banner).getByRole('button', { name: '批量转正' }));
    const dialog = await screen.findByTestId('batch-promote-dialog');
    await user.click(within(dialog).getByRole('button', { name: '确认批量转正（2 话）' }));

    await waitFor(() => {
      expect(batchPromoteCalled).toBe(true);
    });
    expect(onWorkPublished).toHaveBeenCalledTimes(1);

    const invalidated = invalidateSpy.mock.calls.map(([filters]) =>
      JSON.stringify(filters?.queryKey),
    );
    expect(invalidated).toContain(JSON.stringify(orpc.admin.stagingUnits.key()));
    expect(invalidated).toContain(
      JSON.stringify(orpc.admin.chapters.list.key({ input: { params: { workId: 28 } } })),
    );
  });
});
