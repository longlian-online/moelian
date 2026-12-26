import { toast } from '@heroui/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { domLayout, LazyMotion } from 'motion/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import {
  areMangaPagesEqual,
  buildInitialMangaPages,
  buildMangaPagesSavePlan,
  computeKeptOutputNumbers,
  createLocalMangaPages,
} from '@/features/chapters/manga/manga-pages';
import { MangaChapterEditDialog } from '@/features/chapters/manga/MangaChapterEditDialog';
import { WorkChaptersTab } from '@/features/chapters/WorkChaptersTab';
import { uploadEngine } from '@/features/upload/engine';
import { WorkStudioSearchSchema } from '@/features/works/search';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import type { AdminChapterListItem } from '@moelian/contracts/admin';
import { ContentType, PublishStatus } from '@moelian/contracts/common';

import { jsonResponse, orpcErrorResponse } from '../auth/auth-test-helpers';
import { createSampleWorkDetail, resolveRequestUrl } from '../works/works-test-helpers';

const SAMPLE_SVG_DATA_URL =
  'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600"/>';
const PUBLISHED_NOTICE_PATTERN = /当前章节已发布上线/;

const parseJsonBody = (body: BodyInit | null | undefined): unknown =>
  typeof body === 'string' ? JSON.parse(body) : {};

const renderWithProviders = (node: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <LazyMotion features={domLayout} strict>
        {node}
        <ConfirmDialog />
      </LazyMotion>
    </QueryClientProvider>,
  );

const createMangaChapterItem = (
  overrides: Partial<AdminChapterListItem> = {},
): AdminChapterListItem => ({
  id: 801,
  workId: 29,
  title: '第一话 星海',
  sortOrder: 1,
  pageCount: 2,
  wordCount: null,
  status: PublishStatus.Published,
  publishedAt: '2026-12-06T08:00:00.000Z',
  productReady: true,
  viewCount: 18,
  uploaderId: 1,
  createdAt: '2026-12-06T08:00:00.000Z',
  updatedAt: '2026-12-06T08:00:00.000Z',
  ...overrides,
});

beforeEach(() => {
  queryClient.clear();
  useConfirmStore.getState().reset();
});

afterEach(async () => {
  cleanup();
  await queryClient.cancelQueries();
  queryClient.clear();
  useConfirmStore.getState().reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('manga-pages 纯函数契约', () => {
  it('按保留页重新连续编号，精准区分纯调序/删页与补图/单页替换上传计划', () => {
    const initial = buildInitialMangaPages(
      [
        {
          storageName: '000001.webp',
          url: 'https://cdn/1.webp?token=orig',
          thumbnailUrl: 'https://cdn/1.webp!manga_thumb?token=thumb',
          size: 100,
          width: 1200,
          height: 1700,
        },
        { storageName: '000002.webp', url: 'https://cdn/2.webp', size: 200 },
        { storageName: '000003.webp', url: 'https://cdn/3.webp', size: 300 },
      ],
      'k',
    );
    expect(initial[0]).toMatchObject({
      width: 1200,
      height: 1700,
      previewUrl: 'https://cdn/1.webp?token=orig',
      thumbnailUrl: 'https://cdn/1.webp!manga_thumb?token=thumb',
    });
    expect(initial[1]?.thumbnailUrl).toBe('https://cdn/2.webp');
    expect(initial[1]?.width).toBeUndefined();
    expect(areMangaPagesEqual(initial, initial)).toBe(true);
    expect(computeKeptOutputNumbers(initial)).toEqual([1, 2, 3]);

    // 剔除第 2 页并在第 1 页与第 3 页之间插入 1 张新图
    const localAdded = createLocalMangaPages(
      [
        {
          originalName: 'extra.png',
          blob: new Blob([new Uint8Array(150)], { type: 'image/webp' }),
          ext: 'webp',
          mimeType: 'image/webp',
          size: 150,
          width: 800,
          height: 1200,
        },
      ],
      'added',
      () => 'k:local:1',
      () => 'blob:extra',
    );
    const first = initial[0];
    const second = initial[1];
    const third = initial[2];
    const added = localAdded[0];
    expect(first && second && third && added).toBeTruthy();
    if (!first || !second || !third || !added) return;

    const mixed = [third, { ...second, kept: false }, added, first];
    expect(areMangaPagesEqual(mixed, initial)).toBe(false);
    expect(computeKeptOutputNumbers(mixed)).toEqual([1, null, 2, 3]);

    const planned = buildMangaPagesSavePlan(mixed);
    expect(planned.ok).toBe(true);
    if (!planned.ok) return;
    expect(planned.plan.keptCount).toBe(3);
    expect(planned.plan.totalBytes).toBe(550);
    expect(planned.plan.uploadFiles).toHaveLength(1);
    expect(planned.plan.uploadFiles[0]).toMatchObject({
      storageName: '000002.webp',
      size: 150,
      contentType: 'image/webp',
    });
    expect(planned.plan.requestPages).toEqual([
      { source: 'existing', storageName: '000003.webp' },
      { source: 'uploaded', storageName: '000002.webp', size: 150, width: 800, height: 1200 },
      { source: 'existing', storageName: '000001.webp' },
    ]);

    const zeroDimAdded = createLocalMangaPages(
      [
        {
          originalName: 'unknown.avif',
          blob: new Blob([new Uint8Array(90)], { type: 'image/avif' }),
          ext: 'avif',
          mimeType: 'image/avif',
          size: 90,
          width: 0,
          height: 0,
        },
      ],
      'added',
      () => 'k:local:zero',
      () => 'blob:zero',
    );
    const zeroDimPlan = buildMangaPagesSavePlan(zeroDimAdded);
    expect(zeroDimPlan.ok).toBe(true);
    expect(zeroDimPlan.ok ? zeroDimPlan.plan.requestPages : null).toEqual([
      { source: 'uploaded', storageName: '000001.avif', size: 90 },
    ]);

    // 全部剔除被护栏拦截
    const allExcluded = buildMangaPagesSavePlan([
      { ...first, kept: false },
      { ...second, kept: false },
      { ...third, kept: false },
    ]);
    expect(allExcluded.ok).toBe(false);
  });
});

describe('MangaChapterEditDialog', () => {
  it('已发布章节展示蓝条提示，纯调序与剔除只发 1 次 PUT 而不初始化上传会话', async () => {
    const user = userEvent.setup();
    const toastSuccess = vi.spyOn(toast, 'success').mockImplementation(() => '');
    const initCalls: Array<unknown> = [];
    const savedBodies: Array<unknown> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/admin/chapters/801/preview') && method === 'GET') {
          return jsonResponse({
            chapterId: 801,
            workId: 29,
            title: '第一话 星海',
            contentType: ContentType.Manga,
            productId: 501,
            pageCount: 3,
            urls: [SAMPLE_SVG_DATA_URL, SAMPLE_SVG_DATA_URL, SAMPLE_SVG_DATA_URL],
            pages: [
              {
                storageName: '000001.webp',
                url: `${SAMPLE_SVG_DATA_URL}#orig-1`,
                thumbnailUrl: `${SAMPLE_SVG_DATA_URL}#thumb-1`,
                size: 100,
                width: 1200,
                height: 1700,
              },
              { storageName: '000002.webp', url: SAMPLE_SVG_DATA_URL, size: 200 },
              { storageName: '000003.webp', url: SAMPLE_SVG_DATA_URL, size: 300 },
            ],
          });
        }
        if (url.includes('/admin/chapters/801/manga-pages/uploads') && method === 'POST') {
          initCalls.push(parseJsonBody(init?.body));
          return jsonResponse({}, 201);
        }
        if (url.includes('/admin/chapters/801/manga-pages') && method === 'PUT') {
          savedBodies.push(parseJsonBody(init?.body));
          return jsonResponse({ chapterId: 801, pageCount: 2, productId: 502 });
        }
        return jsonResponse({}, 404);
      }),
    );

    const onOpenChange = vi.fn<(open: boolean) => void>();
    renderWithProviders(
      <MangaChapterEditDialog
        chapter={{ id: 801, title: '第一话 星海', status: PublishStatus.Published }}
        isOpen
        workId={29}
        onOpenChange={onOpenChange}
      />,
    );

    await screen.findByText('000001.webp');
    const firstCardImg = screen.getByAltText('第 1 页 000001.webp');
    expect(firstCardImg.getAttribute('src')).toBe(`${SAMPLE_SVG_DATA_URL}#thumb-1`);
    expect(screen.getByText('1200×1700 · 100 B')).toBeTruthy();
    expect(screen.getByText('200 B')).toBeTruthy();
    expect(screen.getByText(PUBLISHED_NOTICE_PATTERN)).toBeTruthy();

    // 将第 1 页后移到第 2 位，再剔除第 3 页（000003.webp）
    await user.click(screen.getByRole('button', { name: '后移第 1 页' }));
    await user.click(screen.getByRole('button', { name: '剔除第 3 页 000003.webp' }));
    await user.click(screen.getByRole('button', { name: '保存修改' }));

    await waitFor(() => {
      expect(savedBodies).toHaveLength(1);
    });
    expect(initCalls).toHaveLength(0);
    expect(savedBodies[0]).toEqual({
      originalProductId: 501,
      pages: [
        { source: 'existing', storageName: '000002.webp' },
        { source: 'existing', storageName: '000001.webp' },
      ],
    });
    expect(toastSuccess).toHaveBeenCalledWith('画页已保存（共 2 页）');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('支持末尾补图与卡片单页替换（含直传新增页槽位），并支持 409 冲突重加载', async () => {
    const user = userEvent.setup();
    vi.spyOn(toast, 'success').mockImplementation(() => '');
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:mock-local-page');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    const processSpy = vi
      .spyOn(uploadEngine, 'processMangaImages')
      .mockImplementation(async (files) =>
        files.map((file) => ({
          originalName: file.name,
          blob: new Blob([new Uint8Array(128)], { type: 'image/webp' }),
          ext: 'webp',
          mimeType: 'image/webp',
          size: 128,
          width: 800,
          height: 1200,
        })),
      );
    const uploadSpy = vi
      .spyOn(uploadEngine, 'uploadPresignedObjects')
      .mockImplementation(async (_items, options) => {
        options?.onProgress?.(100);
      });

    let previewCalls = 0;
    const initBodies: Array<unknown> = [];
    const saveBodies: Array<unknown> = [];
    let shouldConflictOnce = true;

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/admin/chapters/801/preview') && method === 'GET') {
          previewCalls += 1;
          return jsonResponse({
            chapterId: 801,
            workId: 29,
            title: '第一话 星海',
            contentType: ContentType.Manga,
            productId: previewCalls === 1 ? 601 : 602,
            pageCount: 1,
            urls: [SAMPLE_SVG_DATA_URL],
            pages: [{ storageName: '000001.webp', url: SAMPLE_SVG_DATA_URL, size: 90 }],
          });
        }
        if (url.includes('/admin/chapters/801/manga-pages/uploads') && method === 'POST') {
          if (shouldConflictOnce) {
            shouldConflictOnce = false;
            return orpcErrorResponse('UPLOAD_STATE_CONFLICT');
          }
          initBodies.push(parseJsonBody(init?.body));
          return jsonResponse(
            {
              resourceId: 901,
              files: [
                {
                  storageName: '000001.webp',
                  size: 128,
                  url: 'https://cos.example/ExtractManga/chapter-801/new/000001.webp',
                },
                {
                  storageName: '000002.webp',
                  size: 128,
                  url: 'https://cos.example/ExtractManga/chapter-801/new/000002.webp',
                },
              ],
            },
            201,
          );
        }
        if (url.includes('/admin/chapters/801/manga-pages') && method === 'PUT') {
          saveBodies.push(parseJsonBody(init?.body));
          return jsonResponse({ chapterId: 801, pageCount: 2, productId: 901 });
        }
        return jsonResponse({}, 404);
      }),
    );

    const onOpenChange = vi.fn<(open: boolean) => void>();
    renderWithProviders(
      <MangaChapterEditDialog
        chapter={{ id: 801, title: '第一话 星海', status: PublishStatus.Draft }}
        isOpen
        workId={29}
        onOpenChange={onOpenChange}
      />,
    );

    await screen.findByText('000001.webp');

    // 先触发单页替换并保存 -> 遇 409 冲突 -> 点击「重新加载最新画页」
    await user.click(screen.getByRole('button', { name: '替换第 1 页 000001.webp' }));
    const replaceInput = screen.getByTestId('manga-editor-replace-input');
    fireEvent.change(replaceInput, {
      target: { files: [new File([new Uint8Array(64)], 'page1_fixed.png', { type: 'image/png' })] },
    });
    await screen.findByText('page1_fixed.png');
    expect(screen.getByText('已替换')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '保存修改' }));
    const reloadButton = await screen.findByRole('button', { name: '重新加载最新画页' });
    await user.click(reloadButton);
    await screen.findByText('000001.webp');

    // 重新加载后再次执行单页替换 + 末尾补图 -> 成功保存
    await user.click(screen.getByRole('button', { name: '替换第 1 页 000001.webp' }));
    fireEvent.change(screen.getByTestId('manga-editor-replace-input'), {
      target: { files: [new File([new Uint8Array(64)], 'p1_new.png', { type: 'image/png' })] },
    });
    await screen.findByText('p1_new.png');

    fireEvent.change(screen.getByTestId('manga-editor-append-input'), {
      target: { files: [new File([new Uint8Array(64)], 'p2_extra.png', { type: 'image/png' })] },
    });
    await screen.findByText('p2_extra.png');
    expect(screen.getByText('新补页')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '保存修改' }));

    await waitFor(() => {
      expect(saveBodies).toHaveLength(1);
    });
    expect(processSpy).toHaveBeenCalledTimes(3);
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(initBodies[0]).toEqual({
      originalProductId: 602,
      files: [
        { storageName: '000001.webp', size: 128 },
        { storageName: '000002.webp', size: 128 },
      ],
    });
    expect(saveBodies[0]).toEqual({
      originalProductId: 602,
      resourceId: 901,
      pages: [
        { source: 'uploaded', storageName: '000001.webp', size: 128, width: 800, height: 1200 },
        { source: 'uploaded', storageName: '000002.webp', size: 128, width: 800, height: 1200 },
      ],
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe('WorkChaptersTab & ChapterPreviewModal 漫画理图台入口接线', () => {
  it('漫画行菜单展示整理图片（未就绪禁用），灯箱预览顶栏支持一键进入整理图片', async () => {
    const user = userEvent.setup();
    const readyChapter = createMangaChapterItem({
      id: 801,
      title: '第一话 星海',
      productReady: true,
    });
    const unreadyChapter = createMangaChapterItem({
      id: 802,
      title: '第二话 待就绪',
      productReady: false,
      status: PublishStatus.Draft,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/works/29/chapters')) {
          return jsonResponse({ items: [readyChapter, unreadyChapter], total: 2 });
        }
        if (url.includes('/admin/chapters/801/preview')) {
          return jsonResponse({
            chapterId: 801,
            workId: 29,
            title: '第一话 星海',
            contentType: ContentType.Manga,
            productId: 501,
            pageCount: 2,
            urls: [SAMPLE_SVG_DATA_URL, SAMPLE_SVG_DATA_URL],
            pages: [
              { storageName: '000001.webp', url: SAMPLE_SVG_DATA_URL, size: 100 },
              { storageName: '000002.webp', url: SAMPLE_SVG_DATA_URL, size: 120 },
            ],
          });
        }
        return jsonResponse({}, 404);
      }),
    );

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

    await screen.findByText('第一话 星海');

    await user.click(screen.getByRole('button', { name: '更多操作 第二话 待就绪' }));
    const disabledItem = await screen.findByRole('menuitem', { name: '整理图片' });
    expect(disabledItem.getAttribute('aria-disabled')).toBe('true');

    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: '预览 第一话 星海' }));
    expect(await screen.findByTestId('lightbox-counter')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '整理图片' }));
    const editDialog = await screen.findByTestId('manga-chapter-edit-dialog');
    expect(editDialog.textContent).toContain('整理图片 · 第一话 星海');
    await screen.findByText('000001.webp');
  });
});
