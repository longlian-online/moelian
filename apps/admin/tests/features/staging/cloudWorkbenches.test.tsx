import { toast } from '@heroui/react';
import { ORPCError } from '@orpc/client';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { domLayout, LazyMotion } from 'motion/react';
import { createRef } from 'react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CloudMangaWorkbench } from '@/features/staging/CloudMangaWorkbench';
import {
  buildEditableBlocksFromStaging,
  CloudNovelStagingEditor,
} from '@/features/staging/CloudNovelStagingEditor';
import type {
  StagingWorkbenchDirtyEvent,
  WorkbenchSaveHandle,
} from '@/features/staging/staging-helpers';
import { uploadEngine } from '@/features/upload/engine';
import { queryClient } from '@/lib/query-client';
import { useUiStore } from '@/stores/ui.store';
import type { AdminStagingUnitDetail } from '@moelian/contracts/admin';
import { ContentType, StagingUnitStatus } from '@moelian/contracts/common';
import { TAIL_PAGE_FLAG_REASONS } from '@moelian/upload-engine/core';

import { jsonResponse, orpcErrorResponse } from '../auth/auth-test-helpers';
import { resolveRequestUrl } from '../works/works-test-helpers';

const parseRequestJsonBody = (body: BodyInit | null | undefined): unknown =>
  typeof body === 'string' ? (JSON.parse(body) as unknown) : null;

const MANGA_UNIT_ID = '0195f200-0000-7000-8000-000000000001';
const NOVEL_UNIT_ID = '0195f200-0000-7000-8000-000000000002';
const PARTIAL_TITLE_ERROR_RE = /小说正文已保存，但标题更新失败/;

const createMangaUnit = (overrides?: Partial<AdminStagingUnitDetail>): AdminStagingUnitDetail => ({
  id: MANGA_UNIT_ID,
  requestId: 'req-manga-1',
  batchKey: null,
  sourceBundleName: '汉化工房九九组261202发布.zip',
  uploaderId: 1,
  uploaderName: '编辑小莲',
  contentType: ContentType.Manga,
  status: StagingUnitStatus.Ready,
  workId: null,
  workTitle: null,
  targetChapterId: null,
  promotedChapterId: null,
  title: '第36话',
  sortHint: 0,
  suggestedMeta: { workTitle: '拾荒少女', author: '星野', group: '汉化工房九九组' },
  fileCount: 3,
  keptCount: 3,
  flaggedCount: 1,
  totalSize: 300_000,
  pageCount: 3,
  wordCount: null,
  version: 1,
  expiresAt: '2026-12-20T00:00:00.000Z',
  createdAt: '2026-12-08T01:00:00.000Z',
  updatedAt: '2026-12-08T01:00:00.000Z',
  files: [
    {
      fileId: 'p1',
      storageName: '000001.webp',
      originalName: '001.jpg',
      size: 100_000,
      width: 1200,
      height: 1700,
      kept: true,
      uploaded: true,
      uploadUrl: null,
      previewUrl: 'https://cdn.moelian.test/staging/p1.webp',
    },
    {
      fileId: 'p2',
      storageName: '000002.webp',
      originalName: '002.jpg',
      size: 110_000,
      width: 1200,
      height: 1700,
      kept: true,
      uploaded: true,
      uploadUrl: null,
      previewUrl: 'https://cdn.moelian.test/staging/p2.webp',
    },
    {
      fileId: 'p3',
      storageName: '000003.webp',
      originalName: '999-Amor_.jpg',
      size: 90_000,
      width: 1200,
      height: 1700,
      kept: true,
      flaggedReason: TAIL_PAGE_FLAG_REASONS.RECRUIT_OR_PROMO,
      uploaded: true,
      uploadUrl: null,
      previewUrl: 'https://cdn.moelian.test/staging/p3.webp',
    },
  ],
  novelBlocks: null,
  novelImageUrls: null,
  ...overrides,
});

const createNovelUnit = (overrides?: Partial<AdminStagingUnitDetail>): AdminStagingUnitDetail => ({
  id: NOVEL_UNIT_ID,
  requestId: 'req-novel-1',
  batchKey: null,
  sourceBundleName: 'chapter1.docx',
  uploaderId: 1,
  uploaderName: '编辑小莲',
  contentType: ContentType.Novel,
  status: StagingUnitStatus.Ready,
  workId: 18,
  workTitle: '夏末信笺',
  targetChapterId: null,
  promotedChapterId: null,
  title: '第一章 雨停之后',
  sortHint: 0,
  suggestedMeta: null,
  fileCount: 2,
  keptCount: 2,
  flaggedCount: 0,
  totalSize: 48_000,
  pageCount: null,
  wordCount: 10,
  version: 1,
  expiresAt: '2026-12-20T00:00:00.000Z',
  createdAt: '2026-12-08T01:00:00.000Z',
  updatedAt: '2026-12-08T01:00:00.000Z',
  files: [
    {
      fileId: 'idx',
      storageName: 'index.json',
      originalName: 'index.json',
      size: 2048,
      kept: true,
      uploaded: true,
      uploadUrl: null,
      previewUrl: null,
    },
    {
      fileId: 'img1',
      storageName: 'placeholder_1.webp',
      originalName: 'illust-1.png',
      size: 45_952,
      kept: true,
      uploaded: true,
      uploadUrl: null,
      previewUrl: 'https://cdn.moelian.test/staging/placeholder_1.webp',
    },
  ],
  novelBlocks: [
    { type: 'text', content: '夏末的风穿过走廊。' },
    { type: 'text', content: '   ' },
    { type: 'img', url: 'placeholder_1' },
  ],
  novelImageUrls: {
    placeholder_1: 'https://cdn.moelian.test/staging/placeholder_1.webp',
  },
  ...overrides,
});

const renderWithMotion = (node: ReactNode) =>
  render(
    <LazyMotion features={domLayout} strict>
      {node}
    </LazyMotion>,
  );

beforeEach(() => {
  queryClient.clear();
  localStorage.clear();
  useUiStore.setState({ novelEditorMode: 'paper' });
  vi.stubGlobal('ResizeObserver', undefined);
});

afterEach(async () => {
  cleanup();
  await queryClient.cancelQueries();
  queryClient.clear();
  useUiStore.setState({ novelEditorMode: 'paper' });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('CloudMangaWorkbench', () => {
  it('直出云端 previewUrl（零 createObjectURL），支持一键反选 999* 尾页、调序改名与精确提交载荷', async () => {
    const user = userEvent.setup();
    const createObjectUrlSpy = vi.spyOn(URL, 'createObjectURL');
    const toastSuccessSpy = vi.spyOn(toast, 'success').mockImplementation(() => '');
    const onDirtyChange = vi.fn<(event: StagingWorkbenchDirtyEvent) => void>();
    const saveRef = createRef<WorkbenchSaveHandle | null>();

    let capturedPatchBody: unknown = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = resolveRequestUrl(input);
        if (url.includes(`/admin/staging-units/${MANGA_UNIT_ID}`) && init?.method === 'PATCH') {
          capturedPatchBody = parseRequestJsonBody(init.body);
          return jsonResponse({
            id: MANGA_UNIT_ID,
            status: StagingUnitStatus.Ready,
            version: 2,
            workId: null,
            title: '第36话 修订版',
            pageCount: 2,
            wordCount: null,
            updatedAt: '2026-12-08T01:05:00.000Z',
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    render(
      <CloudMangaWorkbench
        saveHandleRef={saveRef}
        unit={createMangaUnit()}
        onDirtyChange={onDirtyChange}
        onRequestRefresh={async () => undefined}
      />,
    );

    expect(createObjectUrlSpy).not.toHaveBeenCalled();
    expect(onDirtyChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('manga-flagged-banner')).toBeTruthy();

    const p1Image = within(screen.getByTestId('cloud-manga-card-p1')).getByRole('img');
    expect(p1Image.getAttribute('src')).toBe('https://cdn.moelian.test/staging/p1.webp');

    // 一键反选疑似尾页
    await user.click(screen.getByRole('button', { name: '一键反选全部疑似尾页' }));
    expect(screen.getByTestId('cloud-manga-card-p3').getAttribute('data-kept')).toBe('false');
    expect(screen.getByRole('button', { name: '恢复全部疑似尾页' })).toBeTruthy();
    expect(onDirtyChange).toHaveBeenLastCalledWith({
      unitId: MANGA_UNIT_ID,
      version: 1,
      dirty: true,
    });

    // 交换第 1、2 页顺序（将第 2 页前移）
    await user.click(screen.getByRole('button', { name: '前移第 2 页' }));

    // 修改章名
    const titleInput = screen.getByLabelText('漫画暂存章节标题');
    await user.clear(titleInput);
    await user.type(titleInput, '第36话 修订版');

    // 打开 Lightbox 核验并关闭
    await user.click(screen.getByRole('button', { name: '预览第 1 页 002.jpg' }));
    expect(await screen.findByTestId('lightbox-virtual-thumbnails')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '关闭灯箱' }));

    // 通过外部句柄保存（模拟顶栏「保存并转正/保存并下一话」复用）
    const nextVersion = await saveRef.current?.save();
    expect(nextVersion).toBe(2);

    expect(capturedPatchBody).toEqual({
      version: 1,
      title: '第36话 修订版',
      files: [
        { fileId: 'p2', kept: true },
        { fileId: 'p1', kept: true },
        { fileId: 'p3', kept: false },
      ],
    });
    expect(toastSuccessSpy).toHaveBeenCalledWith('已保存理图修改（保留 2 页）');
    expect(onDirtyChange).toHaveBeenLastCalledWith({
      unitId: MANGA_UNIT_ID,
      version: 2,
      dirty: false,
    });
  });

  it('仅修改漫画标题时省略 files 载荷，且 silent 保存不触发重复 toast', async () => {
    const user = userEvent.setup();
    const toastSuccessSpy = vi.spyOn(toast, 'success').mockImplementation(() => '');
    const saveRef = createRef<WorkbenchSaveHandle | null>();
    let capturedPatchBody: unknown = null;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        capturedPatchBody = parseRequestJsonBody(init?.body);
        return jsonResponse({
          id: MANGA_UNIT_ID,
          status: StagingUnitStatus.Ready,
          version: 2,
          workId: null,
          title: '第36话 仅改名',
          pageCount: 3,
          wordCount: null,
          updatedAt: '2026-12-08T01:05:00.000Z',
        });
      }),
    );

    render(
      <CloudMangaWorkbench
        saveHandleRef={saveRef}
        unit={createMangaUnit()}
        onRequestRefresh={async () => undefined}
      />,
    );

    const titleInput = screen.getByLabelText('漫画暂存章节标题');
    await user.clear(titleInput);
    await user.type(titleInput, '第36话 仅改名');

    const nextVersion = await saveRef.current?.save({ silentToast: true, deferInvalidate: true });
    expect(nextVersion).toBe(2);
    expect(capturedPatchBody).toEqual({
      version: 1,
      title: '第36话 仅改名',
    });
    expect(toastSuccessSpy).not.toHaveBeenCalled();
  });

  it('全部命中尾页时一键反选强守至少保留 1 页护栏并禁用最后保留页的剔除按钮', async () => {
    const user = userEvent.setup();
    const toastWarningSpy = vi.spyOn(toast, 'warning').mockImplementation(() => '');

    const allFlaggedUnit = createMangaUnit({
      fileCount: 2,
      keptCount: 2,
      flaggedCount: 2,
      files: [
        {
          fileId: 'f1',
          storageName: '000001.webp',
          originalName: '998-credits.jpg',
          size: 50_000,
          kept: true,
          flaggedReason: TAIL_PAGE_FLAG_REASONS.RECRUIT_OR_PROMO,
          uploaded: true,
          uploadUrl: null,
          previewUrl: 'https://cdn.moelian.test/staging/f1.webp',
        },
        {
          fileId: 'f2',
          storageName: '000002.webp',
          originalName: '999-Amor_.jpg',
          size: 50_000,
          kept: true,
          flaggedReason: TAIL_PAGE_FLAG_REASONS.RECRUIT_OR_PROMO,
          uploaded: true,
          uploadUrl: null,
          previewUrl: 'https://cdn.moelian.test/staging/f2.webp',
        },
      ],
    });

    render(<CloudMangaWorkbench unit={allFlaggedUnit} onRequestRefresh={async () => undefined} />);

    await user.click(screen.getByRole('button', { name: '一键反选全部疑似尾页' }));
    expect(toastWarningSpy).toHaveBeenCalledWith('章节至少须保留 1 页有效图片');
    expect(screen.getByTestId('cloud-manga-card-f1').getAttribute('data-kept')).toBe('true');
    expect(screen.getByTestId('cloud-manga-card-f2').getAttribute('data-kept')).toBe('false');

    const lastToggle = screen.getByRole('button', { name: '剔除第 1 页 998-credits.jpg' });
    expect(lastToggle.hasAttribute('disabled')).toBe(true);
  });

  it('遇 409 UPLOAD_STATE_CONFLICT 渲染冲突条并支持一键刷新最新版本恢复', async () => {
    const user = userEvent.setup();
    const onRequestRefresh = vi.fn<() => Promise<void>>(async () => undefined);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => orpcErrorResponse('UPLOAD_STATE_CONFLICT')),
    );

    const { rerender } = render(
      <CloudMangaWorkbench
        unit={createMangaUnit({ version: 1 })}
        onRequestRefresh={onRequestRefresh}
      />,
    );

    await user.click(screen.getByRole('button', { name: '一键反选全部疑似尾页' }));
    await user.click(screen.getByRole('button', { name: '保存修改' }));

    expect(await screen.findByText('版本冲突（409）')).toBeTruthy();

    // 模拟顶栏「刷新」使 unit.version 从 1 升至 2（未点击横幅内刷新按钮），冲突横幅自动解除并解锁输入
    rerender(
      <CloudMangaWorkbench
        unit={createMangaUnit({ version: 2 })}
        onRequestRefresh={onRequestRefresh}
      />,
    );
    await waitFor(() => {
      expect(screen.queryByText('版本冲突（409）')).toBeNull();
    });
    expect(screen.getByLabelText('漫画暂存章节标题').hasAttribute('disabled')).toBe(false);

    // 再次验证点击横幅内「刷新最新版本」按钮直接回调 onRequestRefresh
    await user.click(screen.getByRole('button', { name: '一键反选全部疑似尾页' }));
    await user.click(screen.getByRole('button', { name: '保存修改' }));
    expect(await screen.findByText('版本冲突（409）')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '刷新最新版本' }));
    expect(onRequestRefresh).toHaveBeenCalledTimes(1);
  });

  it('支持按钮选择与画布拖入散图原地补页，脏草稿先静默保存并高亮新补页，409 冲突展示恢复横幅', async () => {
    const user = userEvent.setup();
    const toastSuccessSpy = vi.spyOn(toast, 'success').mockImplementation(() => '');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const appendSpy = vi
      .spyOn(uploadEngine, 'appendStagingPages')
      .mockImplementationOnce(async (_unitId, _input, options) => {
        const nextVersion = (await options.beforePresign?.()) ?? options.version;
        expect(nextVersion).toBe(2);
        return {
          unitId: MANGA_UNIT_ID,
          version: 3,
          pageCount: 3,
          appendedCount: 1,
          appendedFileIds: ['p4'],
          flaggedCount: 0,
          skippedZeroByteCount: 0,
        };
      });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
          return jsonResponse({
            id: MANGA_UNIT_ID,
            status: StagingUnitStatus.Ready,
            version: 2,
            workId: null,
            title: '第36话',
            pageCount: 2,
            wordCount: null,
            updatedAt: '2026-12-08T01:05:00.000Z',
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    const baseUnit = createMangaUnit({ version: 1 });
    const { rerender } = render(
      <CloudMangaWorkbench unit={baseUnit} onRequestRefresh={async () => undefined} />,
    );

    // 非文件拖拽不展示补页遮罩
    const dropzone = screen.getByTestId('manga-append-dropzone');
    fireEvent.dragOver(dropzone, { dataTransfer: { types: ['text/plain'], dropEffect: 'none' } });
    expect(screen.queryByTestId('manga-append-drop-overlay')).toBeNull();

    // 先制造脏草稿（剔除尾页），再拖入图片：应触发遮罩并先静默保存再补页
    await user.click(screen.getByRole('button', { name: '一键反选全部疑似尾页' }));
    fireEvent.dragOver(dropzone, { dataTransfer: { types: ['Files'], dropEffect: 'none' } });
    expect(screen.getByTestId('manga-append-drop-overlay')).toBeTruthy();

    fireEvent.drop(dropzone, {
      dataTransfer: { types: ['Files'], items: [], files: [] },
    });
    expect(screen.queryByTestId('manga-append-drop-overlay')).toBeNull();
    expect(appendSpy).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(toastSuccessSpy).toHaveBeenCalledWith('已补入 1 页图片');
    });
    expect(invalidateSpy).toHaveBeenCalled();

    // 重新渲染包含新补入 p4 的 unit 后应高亮显示「新补页」徽标
    rerender(
      <CloudMangaWorkbench
        unit={createMangaUnit({
          version: 3,
          files: [
            ...baseUnit.files,
            {
              fileId: 'p4',
              storageName: 'append_1.webp',
              originalName: '109-fix.jpg',
              size: 88_000,
              width: 1200,
              height: 1700,
              kept: true,
              uploaded: true,
              uploadUrl: null,
              previewUrl: 'https://cdn.moelian.test/staging/p4.webp',
            },
          ],
        })}
        onRequestRefresh={async () => undefined}
      />,
    );
    expect(screen.getByTestId('cloud-manga-card-p4').getAttribute('data-appended')).toBe('true');
    expect(within(screen.getByTestId('cloud-manga-card-p4')).getByText('新补页')).toBeTruthy();

    // 按钮选择补页遇到 409 冲突时展示版本冲突恢复条
    appendSpy.mockRejectedValueOnce(new ORPCError('UPLOAD_STATE_CONFLICT'));
    const appendFile = new File(['img'], '110.png', { type: 'image/png' });
    await user.upload(screen.getByTestId('manga-append-input'), appendFile);
    expect(await screen.findByText('版本冲突（409）')).toBeTruthy();
  });

  it('多行漫画理图台采用单父容器扁平网格（零行包裹层），跨行重排不触发卸载崩溃且长章节保持行窗口虚拟化', async () => {
    const user = userEvent.setup();
    const nineFiles = Array.from({ length: 9 }, (_item, index) => ({
      fileId: `p${index + 1}`,
      storageName: `${String(index + 1).padStart(6, '0')}.webp`,
      originalName: `${String(index + 105)}.jpg`,
      size: 100_000,
      width: 1350,
      height: 1938,
      kept: true,
      uploaded: true,
      uploadUrl: null,
      previewUrl: `https://cdn.moelian.test/staging/p${index + 1}.webp`,
    }));

    const { rerender } = render(
      <CloudMangaWorkbench
        columns={7}
        unit={createMangaUnit({ fileCount: 9, keptCount: 9, pageCount: 9, files: nineFiles })}
        onRequestRefresh={async () => undefined}
      />,
    );

    const flatGrid = screen.getByTestId('cloud-manga-flat-grid');
    // 全部 9 张卡片必须是同一扁平 CSS Grid 父容器的直接子元素（无行级 wrapper div）
    expect(flatGrid.children.length).toBe(9);
    for (const file of nineFiles) {
      expect(screen.getByTestId(`cloud-manga-card-${file.fileId}`).parentElement).toBe(flatGrid);
    }

    // 所有拖拽把手均声明 touch-none
    const firstHandle = screen.getByRole('button', { name: '拖拽调整第 1 页顺序' });
    expect(firstHandle.className).toContain('touch-none');

    // 将第 2 行第 1 张（p8，第 8 页）跨行跳转至第 1 行第 2 位（第 2 页）
    await user.click(screen.getByRole('button', { name: '将第 8 页跳转到指定页序' }));
    const jumpInput = screen.getByLabelText('将第 8 页移至页码');
    await user.clear(jumpInput);
    await user.type(jumpInput, '2{Enter}');

    const reorderedIds = Array.from(flatGrid.children, (el) => el.getAttribute('data-testid'));
    expect(reorderedIds).toEqual([
      'cloud-manga-card-p1',
      'cloud-manga-card-p8',
      'cloud-manga-card-p2',
      'cloud-manga-card-p3',
      'cloud-manga-card-p4',
      'cloud-manga-card-p5',
      'cloud-manga-card-p6',
      'cloud-manga-card-p7',
      'cloud-manga-card-p9',
    ]);
    expect(screen.getByTestId('cloud-manga-card-p8').parentElement).toBe(flatGrid);

    // 60 页长章节验证仍按可视行窗口虚拟化渲染，而非全量挂载 60 张卡片
    const sixtyFiles = Array.from({ length: 60 }, (_item, index) => ({
      fileId: `long-${index + 1}`,
      storageName: `${String(index + 1).padStart(6, '0')}.webp`,
      originalName: `${String(index + 1).padStart(3, '0')}.jpg`,
      size: 100_000,
      width: 1350,
      height: 1938,
      kept: true,
      uploaded: true,
      uploadUrl: null,
      previewUrl: `https://cdn.moelian.test/staging/long-${index + 1}.webp`,
    }));

    rerender(
      <CloudMangaWorkbench
        columns={7}
        unit={createMangaUnit({
          id: '0195f200-0000-7000-8000-000000000099',
          fileCount: 60,
          keptCount: 60,
          pageCount: 60,
          files: sixtyFiles,
        })}
        onRequestRefresh={async () => undefined}
      />,
    );

    const longGrid = screen.getByTestId('cloud-manga-flat-grid');
    expect(longGrid.children.length).toBeGreaterThan(0);
    expect(longGrid.children.length).toBeLessThan(60);
    expect(Number.parseInt(longGrid.style.paddingBottom, 10)).toBeGreaterThan(0);
  });
});

describe('CloudNovelStagingEditor', () => {
  it('复用 NovelBlockEditor 保留插图预览、支持清理空白段并严格串行链式提交正文与标题', async () => {
    const user = userEvent.setup();
    const toastSuccessSpy = vi.spyOn(toast, 'success').mockImplementation(() => '');
    const callLog: Array<{
      readonly method: string;
      readonly url: string;
      readonly body: unknown;
    }> = [];

    expect(
      buildEditableBlocksFromStaging(
        [{ type: 'img', url: 'placeholder_1' }],
        { placeholder_1: 'https://cdn.moelian.test/p1.webp' },
        'test',
      ),
    ).toEqual([
      {
        id: 'test-0',
        type: 'img',
        imageKey: 'placeholder_1',
        previewUrl: 'https://cdn.moelian.test/p1.webp',
      },
    ]);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = resolveRequestUrl(input);
        const method = init?.method ?? 'GET';
        const body = parseRequestJsonBody(init?.body);
        callLog.push({ method, url, body });

        if (url.endsWith(`/admin/staging-units/${NOVEL_UNIT_ID}/novel-index`) && method === 'PUT') {
          return jsonResponse({
            id: NOVEL_UNIT_ID,
            version: 2,
            wordCount: 16,
            updatedAt: '2026-12-08T01:10:00.000Z',
          });
        }
        if (url.endsWith(`/admin/staging-units/${NOVEL_UNIT_ID}`) && method === 'PATCH') {
          return jsonResponse({
            id: NOVEL_UNIT_ID,
            status: StagingUnitStatus.Ready,
            version: 3,
            workId: 18,
            title: '第一章 雨停之后（校对）',
            pageCount: null,
            wordCount: 16,
            updatedAt: '2026-12-08T01:10:01.000Z',
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderWithMotion(
      <CloudNovelStagingEditor
        unit={createNovelUnit({ version: 1 })}
        onRequestRefresh={async () => undefined}
      />,
    );

    expect(screen.getByAltText('插图 placeholder_1').getAttribute('src')).toBe(
      'https://cdn.moelian.test/staging/placeholder_1.webp',
    );
    expect(screen.getByTestId('novel-editor-word-count').textContent).toContain('9');

    await user.click(screen.getByRole('button', { name: '清理空白段' }));
    expect(screen.getByAltText('插图 placeholder_1')).toBeTruthy();

    const paperArea = screen.getByLabelText('小说正文稿纸');
    expect(paperArea).toHaveProperty('value', '夏末的风穿过走廊。');
    await user.clear(paperArea);
    await user.type(paperArea, '夏末的风穿过走廊，吹起洁白窗帘。');
    expect(screen.getByTestId('novel-editor-word-count').textContent).toContain('16');

    const titleInput = screen.getByLabelText('小说暂存章节标题');
    await user.clear(titleInput);
    await user.type(titleInput, '第一章 雨停之后（校对）');

    await user.click(screen.getByRole('button', { name: '保存修改' }));

    await waitFor(() => {
      expect(callLog).toHaveLength(2);
    });
    expect(callLog[0]?.method).toBe('PUT');
    expect(callLog[0]?.url).toContain(`/admin/staging-units/${NOVEL_UNIT_ID}/novel-index`);
    expect(callLog[0]?.body).toEqual({
      version: 1,
      blocks: [
        { type: 'text', content: '夏末的风穿过走廊，吹起洁白窗帘。' },
        { type: 'img', url: 'placeholder_1' },
      ],
    });
    expect(callLog[1]?.method).toBe('PATCH');
    expect(callLog[1]?.url).toContain(`/admin/staging-units/${NOVEL_UNIT_ID}`);
    expect(callLog[1]?.body).toEqual({
      version: 2,
      title: '第一章 雨停之后（校对）',
    });
    expect(toastSuccessSpy).toHaveBeenCalledWith('已保存小说暂存修改（共 16 字）');
  });

  it('稿纸与逐段切换无缝互通，插图移除后前后稿纸自动合并且支持还原与空行规整', async () => {
    const user = userEvent.setup();
    vi.spyOn(toast, 'info').mockImplementation(() => '');

    renderWithMotion(
      <CloudNovelStagingEditor
        unit={createNovelUnit({
          version: 1,
          novelBlocks: [
            { type: 'text', content: '上文第一段' },
            { type: 'img', url: 'placeholder_1' },
            { type: 'text', content: '下文第二段' },
          ],
        })}
        onRequestRefresh={async () => undefined}
      />,
    );

    expect(screen.getByLabelText('小说正文稿纸（第 1 部分）')).toHaveProperty(
      'value',
      '上文第一段',
    );
    expect(screen.getByLabelText('小说正文稿纸（第 2 部分）')).toHaveProperty(
      'value',
      '下文第二段',
    );

    // 移除中间插图后，前后两段正文自动合并为一张连贯稿纸
    await user.click(screen.getByRole('button', { name: '移除插图 placeholder_1' }));
    const mergedPaper = screen.getByLabelText('小说正文稿纸');
    expect(mergedPaper).toHaveProperty('value', '上文第一段\n\n下文第二段');

    // 输入多余空行与新段落，点清理空白段可立即规整为标准双换行
    await user.type(mergedPaper, '{Enter}{Enter}{Enter}追加第三段');
    expect(mergedPaper).toHaveProperty('value', '上文第一段\n\n下文第二段\n\n\n追加第三段');
    await user.click(screen.getByRole('button', { name: '清理空白段' }));
    expect(screen.getByLabelText('小说正文稿纸')).toHaveProperty(
      'value',
      '上文第一段\n\n下文第二段\n\n追加第三段',
    );

    // 切换至逐段模式可见 3 个段落卡片
    await user.click(screen.getByRole('tab', { name: '逐段' }));
    expect(screen.getByLabelText('第 3 段正文')).toHaveProperty('value', '追加第三段');

    // 切回稿纸并点击还原，草稿与插图同步恢复初始状态
    await user.click(screen.getByRole('tab', { name: '稿纸' }));
    await user.click(screen.getByRole('button', { name: '还原' }));
    expect(screen.getByLabelText('小说正文稿纸（第 1 部分）')).toHaveProperty(
      'value',
      '上文第一段',
    );
    expect(screen.getByLabelText('小说正文稿纸（第 2 部分）')).toHaveProperty(
      'value',
      '下文第二段',
    );
    expect(screen.getByAltText('插图 placeholder_1')).toBeTruthy();
  });

  it('链式保存正文成功而标题失败时保留未保存标题与报错条，重按保存仅以新 version 重试标题', async () => {
    const user = userEvent.setup();
    vi.spyOn(toast, 'success').mockImplementation(() => '');
    const callLog: Array<{ readonly method: string; readonly body: unknown }> = [];
    let patchAttempts = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = resolveRequestUrl(input);
        const method = init?.method ?? 'GET';
        const body = parseRequestJsonBody(init?.body);
        callLog.push({ method, body });

        if (url.endsWith(`/admin/staging-units/${NOVEL_UNIT_ID}/novel-index`) && method === 'PUT') {
          return jsonResponse({
            id: NOVEL_UNIT_ID,
            version: 2,
            wordCount: 14,
            updatedAt: '2026-12-08T01:10:00.000Z',
          });
        }
        if (url.endsWith(`/admin/staging-units/${NOVEL_UNIT_ID}`) && method === 'PATCH') {
          patchAttempts += 1;
          if (patchAttempts === 1) {
            return orpcErrorResponse('BAD_REQUEST');
          }
          return jsonResponse({
            id: NOVEL_UNIT_ID,
            status: StagingUnitStatus.Ready,
            version: 3,
            workId: 18,
            title: '第一章 修订标题',
            pageCount: null,
            wordCount: 14,
            updatedAt: '2026-12-08T01:10:05.000Z',
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    const { rerender } = renderWithMotion(
      <CloudNovelStagingEditor
        unit={createNovelUnit({ version: 1 })}
        onRequestRefresh={async () => undefined}
      />,
    );

    await user.click(screen.getByRole('tab', { name: '逐段' }));
    await user.type(screen.getByLabelText('第 1 段正文'), '追加正文。');
    const titleInput = screen.getByLabelText('小说暂存章节标题');
    await user.clear(titleInput);
    await user.type(titleInput, '第一章 修订标题');

    await user.click(screen.getByRole('button', { name: '保存修改' }));

    // 报错条清晰说明正文已保存、仅标题失败，且标题草稿不丢失
    expect(await screen.findByText(PARTIAL_TITLE_ERROR_RE)).toBeTruthy();
    expect(screen.getByDisplayValue('第一章 修订标题')).toBeTruthy();

    // 模拟缓存失效后 unitQuery 带回 version: 2，标题草稿与报错条仍不被吞没
    rerender(
      <LazyMotion features={domLayout} strict>
        <CloudNovelStagingEditor
          unit={createNovelUnit({
            version: 2,
            novelBlocks: [
              { type: 'text', content: '夏末的风穿过走廊。追加正文。' },
              { type: 'text', content: '   ' },
              { type: 'img', url: 'placeholder_1' },
            ],
          })}
          onRequestRefresh={async () => undefined}
        />
      </LazyMotion>,
    );
    expect(screen.getByText(PARTIAL_TITLE_ERROR_RE)).toBeTruthy();
    expect(screen.getByDisplayValue('第一章 修订标题')).toBeTruthy();

    // 再次点击保存，仅发 PATCH 携带 version: 2，不重复写 PUT novel-index
    await user.click(screen.getByRole('button', { name: '保存修改' }));
    await waitFor(() => {
      expect(callLog).toHaveLength(3);
    });
    expect(callLog[2]).toEqual({
      method: 'PATCH',
      body: { version: 2, title: '第一章 修订标题' },
    });
  });

  it('小说保存遇 409 冲突展示刷新按钮并支持恢复', async () => {
    const user = userEvent.setup();
    const onRequestRefresh = vi.fn<() => Promise<void>>(async () => undefined);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => orpcErrorResponse('UPLOAD_STATE_CONFLICT')),
    );

    renderWithMotion(
      <CloudNovelStagingEditor
        unit={createNovelUnit({ version: 1 })}
        onRequestRefresh={onRequestRefresh}
      />,
    );

    await user.type(screen.getByLabelText('小说正文稿纸'), '{Enter}{Enter}追加一句');
    await user.click(screen.getByRole('button', { name: '保存修改' }));

    expect(await screen.findByText('版本冲突（409）')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '刷新最新版本' }));
    expect(onRequestRefresh).toHaveBeenCalledTimes(1);
  });

  it('支持按钮选择与画布拖入散图原地补页，脏草稿先静默保存并高亮新补页，409 冲突展示恢复横幅', async () => {
    const user = userEvent.setup();
    const toastSuccessSpy = vi.spyOn(toast, 'success').mockImplementation(() => '');
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const appendSpy = vi
      .spyOn(uploadEngine, 'appendStagingPages')
      .mockImplementationOnce(async (_unitId, _input, options) => {
        const nextVersion = (await options.beforePresign?.()) ?? options.version;
        expect(nextVersion).toBe(2);
        return {
          unitId: MANGA_UNIT_ID,
          version: 3,
          pageCount: 3,
          appendedCount: 1,
          appendedFileIds: ['p4'],
          flaggedCount: 0,
          skippedZeroByteCount: 0,
        };
      });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
          return jsonResponse({
            id: MANGA_UNIT_ID,
            status: StagingUnitStatus.Ready,
            version: 2,
            workId: null,
            title: '第36话',
            pageCount: 2,
            wordCount: null,
            updatedAt: '2026-12-08T01:05:00.000Z',
          });
        }
        return jsonResponse({}, 404);
      }),
    );

    const baseUnit = createMangaUnit({ version: 1 });
    const { rerender } = render(
      <CloudMangaWorkbench unit={baseUnit} onRequestRefresh={async () => undefined} />,
    );

    // 非文件拖拽不展示补页遮罩
    const dropzone = screen.getByTestId('manga-append-dropzone');
    fireEvent.dragOver(dropzone, { dataTransfer: { types: ['text/plain'], dropEffect: 'none' } });
    expect(screen.queryByTestId('manga-append-drop-overlay')).toBeNull();

    // 先制造脏草稿（剔除尾页），再拖入图片：应触发遮罩并先静默保存再补页
    await user.click(screen.getByRole('button', { name: '一键反选全部疑似尾页' }));
    fireEvent.dragOver(dropzone, { dataTransfer: { types: ['Files'], dropEffect: 'none' } });
    expect(screen.getByTestId('manga-append-drop-overlay')).toBeTruthy();

    fireEvent.drop(dropzone, {
      dataTransfer: { types: ['Files'], items: [], files: [] },
    });
    expect(screen.queryByTestId('manga-append-drop-overlay')).toBeNull();
    expect(appendSpy).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(toastSuccessSpy).toHaveBeenCalledWith('已补入 1 页图片');
    });
    expect(invalidateSpy).toHaveBeenCalled();

    // 重新渲染包含新补入 p4 的 unit 后应高亮显示「新补页」徽标
    rerender(
      <CloudMangaWorkbench
        unit={createMangaUnit({
          version: 3,
          files: [
            ...baseUnit.files,
            {
              fileId: 'p4',
              storageName: 'append_1.webp',
              originalName: '109-fix.jpg',
              size: 88_000,
              width: 1200,
              height: 1700,
              kept: true,
              uploaded: true,
              uploadUrl: null,
              previewUrl: 'https://cdn.moelian.test/staging/p4.webp',
            },
          ],
        })}
        onRequestRefresh={async () => undefined}
      />,
    );
    expect(screen.getByTestId('cloud-manga-card-p4').getAttribute('data-appended')).toBe('true');
    expect(within(screen.getByTestId('cloud-manga-card-p4')).getByText('新补页')).toBeTruthy();

    // 按钮选择补页遇到 409 冲突时展示版本冲突恢复条
    appendSpy.mockRejectedValueOnce(new ORPCError('UPLOAD_STATE_CONFLICT'));
    const appendFile = new File(['img'], '110.png', { type: 'image/png' });
    await user.upload(screen.getByTestId('manga-append-input'), appendFile);
    expect(await screen.findByText('版本冲突（409）')).toBeTruthy();
  });
});
