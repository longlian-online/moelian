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
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { domLayout, LazyMotion } from 'motion/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import { useAuthStore } from '@/features/auth/auth.store';
import { DEFAULT_STAGING_SEARCH } from '@/features/staging/search';
import type { StagingSearch } from '@/features/staging/search';
import { StagingPageView } from '@/features/staging/StagingPage';
import { uploadEngine } from '@/features/upload/engine';
import { useUploadDialogStore } from '@/features/upload/upload-dialog.store';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import { STAGING_SIDEBAR_DEFAULT_WIDTH, useUiStore } from '@/stores/ui.store';
import type {
  AdminChapterListOutput,
  AdminStagingUnitDetail,
  AdminStagingUnitListItem,
  AdminWorkListOutput,
} from '@moelian/contracts/admin';
import {
  ContentType,
  LengthType,
  PublishStatus,
  SerialStatus,
  StagingUnitStatus,
} from '@moelian/contracts/common';
import { TAIL_PAGE_FLAG_REASONS } from '@moelian/upload-engine/core';

import { jsonResponse, MOCK_ADMIN, orpcErrorResponse } from '../auth/auth-test-helpers';
import { resolveRequestUrl } from '../works/works-test-helpers';

const UNIT_ID_PATH_RE = /\/admin\/staging-units\/([^/?]+)$/;
const WORK_TITLE_PLACEHOLDER_RE = /输入作品书名/;
const UNIT_38_ID = '0195f300-0000-7000-8000-000000000038';
const UNIT_39_ID = '0195f300-0000-7000-8000-000000000039';

const toListOutput = (
  store: ReadonlyMap<string, AdminStagingUnitDetail>,
  withPreview: boolean,
): { readonly items: Array<AdminStagingUnitListItem>; readonly total: number } => {
  const items: Array<AdminStagingUnitListItem> = [];
  for (const detail of store.values()) {
    items.push({
      ...detail,
      previewUrl: withPreview ? (detail.files[0]?.previewUrl ?? null) : null,
    });
  }
  return { items, total: items.length };
};

const readInputValue = (element: HTMLElement): string =>
  element instanceof HTMLInputElement ? element.value : '';

const UNIT_36_ID = '0195f300-0000-7000-8000-000000000036';
const UNIT_37_ID = '0195f300-0000-7000-8000-000000000037';

const parseJsonBody = (body: BodyInit | null | undefined): unknown =>
  typeof body === 'string' ? (JSON.parse(body) as unknown) : null;

const createListItem = (
  overrides: Partial<AdminStagingUnitListItem> & { readonly id: string; readonly title: string },
): AdminStagingUnitListItem => ({
  batchKey: '0195f300-0000-7000-8000-0000000000aa',
  sourceBundleName: '汉化工房九九组261202发布.zip',
  uploaderId: 1,
  uploaderName: '编辑小莲',
  contentType: ContentType.Manga,
  status: StagingUnitStatus.Ready,
  workId: null,
  workTitle: null,
  targetChapterId: null,
  promotedChapterId: null,
  sortHint: 0,
  suggestedMeta: {
    workTitle: '拾荒少女',
    author: '星野',
    group: '汉化工房九九组',
  },
  fileCount: 3,
  keptCount: 3,
  flaggedCount: 0,
  totalSize: 300_000,
  pageCount: 3,
  wordCount: null,
  version: 1,
  expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
  createdAt: '2026-12-08T01:00:00.000Z',
  updatedAt: '2026-12-08T01:00:00.000Z',
  previewUrl: 'https://cdn.moelian.test/staging/thumb.webp',
  ...overrides,
});

const toUnitDetail = (item: AdminStagingUnitListItem): AdminStagingUnitDetail => ({
  ...item,
  requestId: `req-${item.id}`,
  files: [
    {
      fileId: `${item.id}-p1`,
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
      fileId: `${item.id}-p2`,
      storageName: '000002.webp',
      originalName: '999-Amor_.jpg',
      size: 90_000,
      width: 1200,
      height: 1700,
      kept: true,
      flaggedReason: item.flaggedCount > 0 ? TAIL_PAGE_FLAG_REASONS.RECRUIT_OR_PROMO : undefined,
      uploaded: true,
      uploadUrl: null,
      previewUrl: 'https://cdn.moelian.test/staging/p2.webp',
    },
  ],
  novelBlocks: null,
  novelImageUrls: null,
});

const SAMPLE_WORKS_LIST: AdminWorkListOutput = {
  items: [
    {
      id: 42,
      title: '拾荒少女',
      author: '星野',
      group: '汉化工房九九组',
      description: '',
      contentType: ContentType.Manga,
      lengthType: LengthType.Long,
      serialStatus: SerialStatus.Serializing,
      status: PublishStatus.Published,
      publishedAt: '2026-10-01T00:00:00.000Z',
      coverUrl: null,
      viewCount: 100,
      chapterViewCount: 500,
      classificationCount: 0,
      tags: [],
      publishedChapterCount: 35,
      totalChapterCount: 35,
      readyDraftChapterCount: 0,
      lastChapterPublishedAt: '2026-12-01T00:00:00.000Z',
      createdAt: '2026-10-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  ],
  total: 1,
};

const SAMPLE_LATEST_CHAPTERS: AdminChapterListOutput = {
  items: [
    {
      id: 350,
      workId: 42,
      title: '第35话',
      sortOrder: 35,
      pageCount: 22,
      wordCount: null,
      status: PublishStatus.Published,
      publishedAt: '2026-12-01T00:00:00.000Z',
      productReady: true,
      viewCount: 90,
      uploaderId: 1,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
  ],
  total: 1,
};

const renderStagingPage = (
  initialSearch: StagingSearch = DEFAULT_STAGING_SEARCH,
  onSearchSpy?: (next: StagingSearch) => void,
) => {
  const Harness = () => {
    const [search, setSearch] = useState<StagingSearch>(initialSearch);
    return (
      <StagingPageView
        search={search}
        onSearchChange={(next) => {
          onSearchSpy?.(next);
          setSearch(next);
        }}
      />
    );
  };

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
  const stagingRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/staging',
    component: Harness,
  });
  const workRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/works/$workId',
    component: () => <div>单作页</div>,
  });

  const router = createRouter({
    routeTree: rootRoute.addChildren([stagingRoute, workRoute]),
    history: createMemoryHistory({ initialEntries: ['/staging'] }),
  });

  return render(<RouterProvider router={router} />);
};

beforeEach(() => {
  localStorage.clear();
  queryClient.clear();
  useConfirmStore.getState().reset();
  useUploadDialogStore.getState().close();
  useUiStore.setState({ stagingSidebarWidth: STAGING_SIDEBAR_DEFAULT_WIDTH });
  useAuthStore.getState().setSession('token-1', MOCK_ADMIN);
  vi.stubGlobal('ResizeObserver', undefined);
});

afterEach(async () => {
  cleanup();
  await queryClient.cancelQueries();
  queryClient.clear();
  useConfirmStore.getState().reset();
  useUploadDialogStore.getState().close();
  useAuthStore.getState().reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('StagingPageView Master-Detail', () => {
  it('左队列聚类渲染与 48h 临期高亮、右画布零弹窗切话、保存并下一话、脏切确认与放弃暂存', async () => {
    const user = userEvent.setup();
    vi.spyOn(toast, 'success').mockImplementation(() => '');
    const searchSpy = vi.fn<(next: StagingSearch) => void>();

    const unit36 = createListItem({
      id: UNIT_36_ID,
      title: '第36话',
      sortHint: 0,
      flaggedCount: 1,
    });
    const unit37 = createListItem({
      id: UNIT_37_ID,
      title: '第37话',
      sortHint: 1,
      flaggedCount: 0,
    });
    const store = new Map<string, AdminStagingUnitDetail>([
      [UNIT_36_ID, toUnitDetail(unit36)],
      [UNIT_37_ID, toUnitDetail(unit37)],
    ]);
    const deletedIds: Array<string> = [];
    const patchedBodies: Array<{ readonly id: string; readonly body: unknown }> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = resolveRequestUrl(input);
        const method = init?.method ?? 'GET';

        if (url.includes('/admin/staging-units') && method === 'GET') {
          const match = UNIT_ID_PATH_RE.exec(url);
          if (match?.[1] !== undefined) {
            const detail = store.get(match[1]);
            return detail !== undefined ? jsonResponse(detail) : jsonResponse({}, 404);
          }
          return jsonResponse(toListOutput(store, true));
        }

        if (url.includes('/admin/staging-units/') && method === 'PATCH') {
          const match = UNIT_ID_PATH_RE.exec(url);
          const id = match?.[1] ?? '';
          const body = parseJsonBody(init?.body);
          patchedBodies.push({ id, body });
          const current = store.get(id);
          if (current !== undefined) {
            const nextVersion = current.version + 1;
            const nextTitle =
              typeof body === 'object' &&
              body !== null &&
              'title' in body &&
              typeof body.title === 'string'
                ? body.title
                : current.title;
            store.set(id, { ...current, version: nextVersion, title: nextTitle });
            return jsonResponse({
              id,
              status: StagingUnitStatus.Ready,
              version: nextVersion,
              workId: current.workId,
              title: nextTitle,
              pageCount: 2,
              wordCount: null,
              updatedAt: '2026-12-08T01:10:00.000Z',
            });
          }
        }

        if (url.includes('/admin/staging-units/') && method === 'DELETE') {
          const match = UNIT_ID_PATH_RE.exec(url);
          const id = match?.[1] ?? '';
          deletedIds.push(id);
          store.delete(id);
          return jsonResponse({ id, discarded: true });
        }

        return jsonResponse({}, 404);
      }),
    );

    renderStagingPage(DEFAULT_STAGING_SEARCH, searchSpy);

    // 桌面端自动铺开队列首条第 36 话并展示 48h 临期与尾页点标，且单话转正配置按钮无双 button 嵌套
    expect(await screen.findByTestId(`staging-queue-item-${UNIT_36_ID}`)).toBeTruthy();
    expect(screen.getByTestId(`staging-flagged-dot-${UNIT_36_ID}`)).toBeTruthy();
    expect(await screen.findByTestId('cloud-manga-workbench')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: '配置转正发布选项' })).toHaveLength(1);

    // 验证同步 onDrop 立即调用 uploadEngine.inspect 移交 openForInbox
    const inspectResultPromise = Promise.resolve({
      inspectionId: 'insp-drop',
      context: { mode: 'inbox' as const },
      paradigm: 'A_BUNDLE' as const,
      sourceBundleName: 'drop.zip',
      items: [],
      conflicts: [],
      txtSplitPreview: null,
      errors: [],
      warnings: [],
      ignoredSystemFilesCount: 0,
      flaggedTailPageCount: 0,
      totalFiles: 0,
      totalBytes: 0,
      canCommit: false,
    });
    const inspectSpy = vi.spyOn(uploadEngine, 'inspect').mockReturnValueOnce(inspectResultPromise);
    fireEvent.drop(screen.getByTestId('staging-inbox-dropzone'), {
      dataTransfer: { items: [], files: [] },
    });
    expect(inspectSpy).toHaveBeenCalledTimes(1);
    expect(useUploadDialogStore.getState().isOpen).toBe(true);
    expect(useUploadDialogStore.getState().initialInspection).toBe(inspectResultPromise);
    useUploadDialogStore.getState().close();

    // 在画布修改第 36 话标题 -> 点击左队列当前激活的第 36 话不误弹脏切确认；点击第 37 话才触发 confirm
    const titleInput = screen.getByLabelText('漫画暂存章节标题');
    await user.clear(titleInput);
    await user.type(titleInput, '第36话 修订');

    // 在输入控件内按 Alt+ArrowDown 不应劫持切话
    fireEvent.keyDown(titleInput, { key: 'ArrowDown', altKey: true });
    expect(screen.queryByText('放弃未保存的整理修改？')).toBeNull();

    // 桌面端默认激活首话时点击同一话不应触发脏切确认
    await user.click(
      within(screen.getByTestId(`staging-queue-item-${UNIT_36_ID}`)).getByRole('button'),
    );
    expect(screen.queryByText('放弃未保存的整理修改？')).toBeNull();

    await user.click(
      within(screen.getByTestId(`staging-queue-item-${UNIT_37_ID}`)).getByRole('button'),
    );
    expect(await screen.findByText('放弃未保存的整理修改？')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '继续编辑' }));

    // 点击「保存并下一话」：保存第 36 话并无缝切到第 37 话同步 URL unitId
    await user.click(screen.getByRole('button', { name: '保存并下一话' }));
    await waitFor(() => {
      expect(patchedBodies).toHaveLength(1);
      expect(searchSpy).toHaveBeenLastCalledWith(expect.objectContaining({ unitId: UNIT_37_ID }));
    });

    // 放弃第 37 话走危险 confirm 后调 DELETE
    await waitFor(() => {
      expect(readInputValue(screen.getByLabelText('漫画暂存章节标题'))).toBe('第37话');
    });
    await user.click(screen.getByRole('button', { name: '放弃' }));
    expect(await screen.findByText('放弃暂存话《第37话》？')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '确认放弃' }));

    await waitFor(() => {
      expect(deletedIds).toEqual([UNIT_37_ID]);
    });
  });

  it('支持右画布展开 WorkClaimPanel 展示候选最新话与一键绑定、单层 QuickCreateWorkDrawer 就地建书绑定及多选浮条批量转正', async () => {
    const user = userEvent.setup();
    vi.spyOn(toast, 'success').mockImplementation(() => '');

    const store = new Map<string, AdminStagingUnitDetail>([
      [UNIT_36_ID, toUnitDetail(createListItem({ id: UNIT_36_ID, title: '第36话', sortHint: 0 }))],
      [UNIT_37_ID, toUnitDetail(createListItem({ id: UNIT_37_ID, title: '第37话', sortHint: 1 }))],
    ]);
    let batchPromoteBody: unknown = null;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = resolveRequestUrl(input);
        const method = init?.method ?? 'GET';

        if (url.includes('/admin/works/42/chapters')) {
          return jsonResponse(SAMPLE_LATEST_CHAPTERS);
        }
        if (url.includes('/admin/works') && method === 'GET') {
          return jsonResponse(SAMPLE_WORKS_LIST);
        }
        if (url.includes('/admin/tags/all')) {
          return jsonResponse([]);
        }
        if (url.includes('/admin/works') && method === 'POST') {
          return jsonResponse(
            {
              ...SAMPLE_WORKS_LIST.items[0],
              id: 99,
              title: '拾荒少女（新建）',
              status: PublishStatus.Draft,
            },
            201,
          );
        }
        if (url.includes('/admin/staging-units/batch-promote') && method === 'POST') {
          batchPromoteBody = parseJsonBody(init?.body);
          store.clear();
          return jsonResponse({
            workId: 99,
            workStatus: PublishStatus.Published,
            workAutoUnpublished: false,
            lastChapterPublishedAt: '2026-12-08T01:25:00.000Z',
            promoted: [
              {
                unitId: UNIT_36_ID,
                chapterId: 1001,
                title: '第36话',
                pageCount: 2,
                wordCount: null,
              },
              {
                unitId: UNIT_37_ID,
                chapterId: 1002,
                title: '第37话',
                pageCount: 2,
                wordCount: null,
              },
            ],
          });
        }
        if (url.includes('/admin/staging-units') && method === 'GET') {
          const match = UNIT_ID_PATH_RE.exec(url);
          if (match?.[1] !== undefined) {
            const detail = store.get(match[1]);
            return detail !== undefined ? jsonResponse(detail) : jsonResponse({}, 404);
          }
          return jsonResponse(toListOutput(store, false));
        }
        if (url.includes('/admin/staging-units/') && method === 'PATCH') {
          const match = UNIT_ID_PATH_RE.exec(url);
          const id = match?.[1] ?? '';
          const body = parseJsonBody(init?.body);
          const current = store.get(id);
          if (current !== undefined) {
            const nextWorkId =
              typeof body === 'object' &&
              body !== null &&
              'workId' in body &&
              typeof body.workId === 'number'
                ? body.workId
                : current.workId;
            const nextWorkTitle = nextWorkId === 99 ? '拾荒少女（新建）' : '拾荒少女';
            const nextVersion = current.version + 1;
            store.set(id, {
              ...current,
              version: nextVersion,
              workId: nextWorkId,
              workTitle: nextWorkTitle,
            });
            return jsonResponse({
              id,
              status: StagingUnitStatus.Ready,
              version: nextVersion,
              workId: nextWorkId,
              title: current.title,
              pageCount: 2,
              wordCount: null,
              updatedAt: '2026-12-08T01:20:00.000Z',
            });
          }
        }
        return jsonResponse({}, 404);
      }),
    );

    renderStagingPage({ ...DEFAULT_STAGING_SEARCH, unitId: UNIT_36_ID });

    // 展开内嵌 WorkClaimPanel，核验候选作品最新话「最新：#35 第35话」
    const claimTrigger = await screen.findByTestId('canvas-work-claim-trigger');
    await user.click(claimTrigger);
    expect(await screen.findByTestId('work-claim-panel')).toBeTruthy();
    expect(await screen.findByText('最新：#35 第35话')).toBeTruthy();

    // 拉起单层 QuickCreateWorkDrawer，验证预填书名/作者/汉化组与锁定提示，提交建书自动绑定 2 话
    await user.click(screen.getByRole('button', { name: '带元数据就地新建作品' }));
    const drawer = await screen.findByTestId('quick-create-work-drawer');
    expect(within(drawer).getByText('已按暂存内容锁定作品类型')).toBeTruthy();
    expect(readInputValue(within(drawer).getByPlaceholderText(WORK_TITLE_PLACEHOLDER_RE))).toBe(
      '拾荒少女',
    );
    await user.click(within(drawer).getByRole('button', { name: '创建作品并绑定' }));

    await waitFor(() => {
      expect(screen.queryByTestId('quick-create-work-drawer')).toBeNull();
    });
    expect(await screen.findByText('归属：拾荒少女（新建）')).toBeTruthy();

    // 勾选聚类触发 MotionFloatBar -> 批量转正入库
    await user.click(screen.getByRole('checkbox', { name: '选择聚类 拾荒少女（新建）' }));
    const floatBar = await screen.findByTestId('staging-selection-float-bar');
    await user.click(within(floatBar).getByRole('button', { name: '批量转正入库' }));

    const promoteDialog = await screen.findByTestId('batch-promote-dialog');
    await user.click(within(promoteDialog).getByText('转正后立即发布所选章节'));
    await user.click(within(promoteDialog).getByText('若作品为草稿则同步上架作品'));
    await user.click(within(promoteDialog).getByRole('button', { name: '确认批量转正（2 话）' }));

    await waitFor(() => {
      expect(batchPromoteBody).toEqual({
        workId: 99,
        units: [
          { id: UNIT_36_ID, version: 2, title: '第36话' },
          { id: UNIT_37_ID, version: 2, title: '第37话' },
        ],
        autoPublish: true,
        publishWork: true,
      });
    });
  });

  it('深链 ?unitId= 直显画布且 409 冲突一键刷新可恢复', async () => {
    const user = userEvent.setup();
    let getCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = resolveRequestUrl(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith(`/admin/staging-units/${UNIT_36_ID}`) && method === 'GET') {
          getCount += 1;
          return jsonResponse(
            toUnitDetail(
              createListItem({
                id: UNIT_36_ID,
                title: getCount === 1 ? '第36话' : '第36话 最新版',
                version: getCount,
              }),
            ),
          );
        }
        if (url.includes('/admin/staging-units') && method === 'GET') {
          return jsonResponse({ items: [], total: 0 });
        }
        if (url.endsWith(`/admin/staging-units/${UNIT_36_ID}`) && method === 'PATCH') {
          return orpcErrorResponse('UPLOAD_STATE_CONFLICT');
        }
        return jsonResponse({}, 404);
      }),
    );

    renderStagingPage({ ...DEFAULT_STAGING_SEARCH, unitId: UNIT_36_ID });
    const titleInput = await screen.findByLabelText('漫画暂存章节标题');
    await user.type(titleInput, ' 本地改');
    await user.click(screen.getByRole('button', { name: '保存修改' }));

    expect(await screen.findByText('版本冲突（409）')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '刷新最新版本' }));

    await waitFor(() => {
      expect(readInputValue(screen.getByLabelText('漫画暂存章节标题'))).toBe('第36话 最新版');
    });
  });

  it('未识别作品认领仅绑定当前单话（不连坐同桶无关话），且支持一键绑定既有作品与单话保存并转正', async () => {
    const user = userEvent.setup();
    const toastSuccessSpy = vi.spyOn(toast, 'success').mockImplementation(() => '');
    const patchedIds: Array<string> = [];
    let promoteBody: unknown = null;

    const store = new Map<string, AdminStagingUnitDetail>([
      [
        UNIT_38_ID,
        toUnitDetail(
          createListItem({
            id: UNIT_38_ID,
            title: '散装第1话',
            suggestedMeta: null,
            sortHint: 0,
          }),
        ),
      ],
      [
        UNIT_39_ID,
        toUnitDetail(
          createListItem({
            id: UNIT_39_ID,
            title: '无关散装话',
            suggestedMeta: null,
            sortHint: 1,
          }),
        ),
      ],
    ]);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = resolveRequestUrl(input);
        const method = init?.method ?? 'GET';
        if (url.includes('/admin/works/42/chapters')) {
          return jsonResponse(SAMPLE_LATEST_CHAPTERS);
        }
        if (url.includes('/admin/works') && method === 'GET') {
          return jsonResponse(SAMPLE_WORKS_LIST);
        }
        if (url.endsWith(`/admin/staging-units/${UNIT_38_ID}/promote`) && method === 'POST') {
          promoteBody = parseJsonBody(init?.body);
          const current = store.get(UNIT_38_ID);
          if (current !== undefined) {
            store.set(UNIT_38_ID, {
              ...current,
              status: StagingUnitStatus.Promoted,
              version: current.version + 1,
            });
          }
          return jsonResponse({
            chapterId: 3001,
            workId: 42,
            title: '散装第1话 校对',
            status: PublishStatus.Published,
            pageCount: 2,
            wordCount: null,
            workStatus: PublishStatus.Published,
            workAutoUnpublished: false,
            lastChapterPublishedAt: '2026-12-08T01:30:00.000Z',
          });
        }
        if (url.includes('/admin/staging-units/') && method === 'PATCH') {
          const match = UNIT_ID_PATH_RE.exec(url);
          const id = match?.[1] ?? '';
          const body = parseJsonBody(init?.body);
          const current = store.get(id);
          if (current !== undefined) {
            const nextVersion = current.version + 1;
            const nextWorkId =
              typeof body === 'object' &&
              body !== null &&
              'workId' in body &&
              typeof body.workId === 'number'
                ? body.workId
                : current.workId;
            const nextTitle =
              typeof body === 'object' &&
              body !== null &&
              'title' in body &&
              typeof body.title === 'string'
                ? body.title
                : current.title;
            if (nextWorkId !== current.workId) {
              patchedIds.push(id);
            }
            store.set(id, {
              ...current,
              version: nextVersion,
              workId: nextWorkId,
              workTitle: nextWorkId === 42 ? '拾荒少女' : current.workTitle,
              title: nextTitle,
            });
            return jsonResponse({
              id,
              status: StagingUnitStatus.Ready,
              version: nextVersion,
              workId: nextWorkId,
              title: nextTitle,
              pageCount: 2,
              wordCount: null,
              updatedAt: '2026-12-08T01:28:00.000Z',
            });
          }
        }
        if (url.includes('/admin/staging-units') && method === 'GET') {
          const match = UNIT_ID_PATH_RE.exec(url);
          if (match?.[1] !== undefined) {
            const detail = store.get(match[1]);
            return detail !== undefined ? jsonResponse(detail) : jsonResponse({}, 404);
          }
          return jsonResponse(toListOutput(store, false));
        }
        return jsonResponse({}, 404);
      }),
    );

    renderStagingPage({ ...DEFAULT_STAGING_SEARCH, unitId: UNIT_38_ID });

    // 打开未识别作品单话认领面板 -> 仅绑定当前 1 话，不应连坐 UNIT_39_ID
    await user.click(await screen.findByTestId('canvas-work-claim-trigger'));
    const candidate = await screen.findByTestId('work-claim-candidate-42');
    await user.click(within(candidate).getByRole('button', { name: '绑定' }));

    await waitFor(() => {
      expect(patchedIds).toEqual([UNIT_38_ID]);
    });
    expect(await screen.findByText('归属：拾荒少女')).toBeTruthy();

    // 配置单话转正发布选项并修改标题 -> 点击「保存并转正」仅弹一次转正成功 toast 且携带新 version
    await user.click(screen.getByRole('button', { name: '配置转正发布选项' }));
    expect(await screen.findByText('单话转正发布选项')).toBeTruthy();
    await user.click(screen.getByText('转正后立即发布章节'));
    await user.keyboard('{Escape}');

    const titleInput = screen.getByLabelText('漫画暂存章节标题');
    await user.clear(titleInput);
    await user.type(titleInput, '散装第1话 校对');
    toastSuccessSpy.mockClear();

    await user.click(screen.getByRole('button', { name: '保存并转正' }));
    await waitFor(() => {
      expect(promoteBody).toEqual({
        version: 3,
        workId: 42,
        targetChapterId: null,
        autoPublish: true,
        publishWork: false,
      });
    });
    expect(toastSuccessSpy).toHaveBeenCalledTimes(1);
    expect(toastSuccessSpy).toHaveBeenCalledWith('已转正并发布《散装第1话 校对》');
  });

  it('批量转正透传含单章替换项的完整选集由 BatchPromoteDialog 统一跳过提示，并覆盖 410 过期返回刷新', async () => {
    const user = userEvent.setup();
    let listRequests = 0;

    const boundNormal = createListItem({
      id: UNIT_36_ID,
      title: '第36话',
      workId: 42,
      workTitle: '拾荒少女',
      sortHint: 0,
    });
    const boundReplace = createListItem({
      id: UNIT_37_ID,
      title: '第35话（替换）',
      workId: 42,
      workTitle: '拾荒少女',
      targetChapterId: 501,
      sortHint: 1,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = resolveRequestUrl(input);
        if (url.endsWith(`/admin/staging-units/${UNIT_38_ID}`)) {
          return orpcErrorResponse('STAGING_UNIT_EXPIRED');
        }
        if (url.endsWith(`/admin/staging-units/${UNIT_36_ID}`)) {
          return jsonResponse(toUnitDetail(boundNormal));
        }
        if (url.includes('/admin/staging-units')) {
          listRequests += 1;
          return jsonResponse({ items: [boundNormal, boundReplace], total: 2 });
        }
        return jsonResponse({}, 404);
      }),
    );

    const searchSpy = vi.fn<(next: StagingSearch) => void>();
    renderStagingPage({ ...DEFAULT_STAGING_SEARCH, unitId: UNIT_38_ID }, searchSpy);

    // 410 过期错误视图点击「返回并刷新队列」触发缓存失效与退回队列
    const backRefreshBtn = await screen.findByRole('button', { name: '返回并刷新队列' });
    const countBeforeRefresh = listRequests;
    await user.click(backRefreshBtn);
    await waitFor(() => {
      expect(listRequests).toBeGreaterThan(countBeforeRefresh);
      expect(searchSpy).toHaveBeenCalledWith(expect.objectContaining({ unitId: undefined }));
    });

    // 勾选聚类全部 2 话（含 1 话单章替换）打开批量转正，验证 BatchPromoteDialog 显示跳过提示
    await user.click(await screen.findByRole('checkbox', { name: '选择聚类 拾荒少女' }));
    const floatBar = await screen.findByTestId('staging-selection-float-bar');
    await user.click(within(floatBar).getByRole('button', { name: '批量转正入库' }));

    const promoteDialog = await screen.findByTestId('batch-promote-dialog');
    expect(
      within(promoteDialog).getByTestId('batch-promote-skipped-replace').textContent,
    ).toContain('已自动跳过 1 话「单章替换」暂存项');
  });

  it('保存并转正遇业务错误（如重名冲突）与脏态点就地新建后取消均同步刷新最新 version 不自撞 409', async () => {
    const user = userEvent.setup();
    vi.spyOn(toast, 'danger').mockImplementation(() => '');
    vi.spyOn(toast, 'success').mockImplementation(() => '');

    const patchVersions: Array<number> = [];
    const store = new Map<string, AdminStagingUnitDetail>([
      [
        UNIT_36_ID,
        toUnitDetail(
          createListItem({
            id: UNIT_36_ID,
            title: '第36话',
            workId: 42,
            workTitle: '拾荒少女',
            version: 1,
          }),
        ),
      ],
    ]);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = resolveRequestUrl(input);
        const method = init?.method ?? 'GET';
        if (url.includes('/admin/works/42/chapters')) {
          return jsonResponse(SAMPLE_LATEST_CHAPTERS);
        }
        if (url.includes('/admin/works') && method === 'GET') {
          return jsonResponse(SAMPLE_WORKS_LIST);
        }
        if (url.includes('/admin/tags/all')) {
          return jsonResponse([]);
        }
        if (url.endsWith(`/admin/staging-units/${UNIT_36_ID}/promote`) && method === 'POST') {
          return orpcErrorResponse('CHAPTER_TITLE_CONFLICT');
        }
        if (url.endsWith(`/admin/staging-units/${UNIT_36_ID}`) && method === 'PATCH') {
          const body = parseJsonBody(init?.body);
          const current = store.get(UNIT_36_ID);
          if (
            current !== undefined &&
            typeof body === 'object' &&
            body !== null &&
            'version' in body &&
            typeof body.version === 'number'
          ) {
            patchVersions.push(body.version);
            if (body.version !== current.version) {
              return orpcErrorResponse('UPLOAD_STATE_CONFLICT');
            }
            const nextTitle =
              'title' in body && typeof body.title === 'string' ? body.title : current.title;
            const nextVersion = current.version + 1;
            store.set(UNIT_36_ID, { ...current, version: nextVersion, title: nextTitle });
            return jsonResponse({
              id: UNIT_36_ID,
              status: StagingUnitStatus.Ready,
              version: nextVersion,
              workId: current.workId,
              title: nextTitle,
              pageCount: 2,
              wordCount: null,
              updatedAt: '2026-12-08T01:35:00.000Z',
            });
          }
        }
        if (url.includes('/admin/staging-units') && method === 'GET') {
          const match = UNIT_ID_PATH_RE.exec(url);
          if (match?.[1] !== undefined) {
            const detail = store.get(match[1]);
            return detail !== undefined ? jsonResponse(detail) : jsonResponse({}, 404);
          }
          return jsonResponse(toListOutput(store, false));
        }
        return jsonResponse({}, 404);
      }),
    );

    renderStagingPage({ ...DEFAULT_STAGING_SEARCH, unitId: UNIT_36_ID });

    // 路径 A：脏态「保存并转正」中 save 升版 v1->v2 后 promote 抛 CHAPTER_TITLE_CONFLICT -> 画布刷新至 v2 不回弹
    const titleInput = await screen.findByLabelText('漫画暂存章节标题');
    await user.clear(titleInput);
    await user.type(titleInput, '第36话 重名');
    await user.click(screen.getByRole('button', { name: '保存并转正' }));

    await waitFor(() => {
      expect(patchVersions).toEqual([1]);
      expect(readInputValue(screen.getByLabelText('漫画暂存章节标题'))).toBe('第36话 重名');
    });

    // 路径 B：继续改名并点「带元数据就地新建作品」后点「取消」-> 静默保存 v2->v3 且立即刷新缓存至 v3
    await user.clear(titleInput);
    await user.type(titleInput, '第36话 新名');
    await user.click(screen.getByTestId('canvas-work-claim-trigger'));
    await user.click(await screen.findByRole('button', { name: '带元数据就地新建作品' }));
    const drawer = await screen.findByTestId('quick-create-work-drawer');
    await user.click(within(drawer).getByRole('button', { name: '取消' }));

    await waitFor(() => {
      expect(patchVersions).toEqual([1, 2]);
      expect(readInputValue(screen.getByLabelText('漫画暂存章节标题'))).toBe('第36话 新名');
    });

    // 再次编辑并保存应携带最新 version: 3，绝不自撞 409
    await user.type(titleInput, ' 终版');
    await user.click(screen.getByRole('button', { name: '保存修改' }));
    await waitFor(() => {
      expect(patchVersions).toEqual([1, 2, 3]);
    });
  });

  it('拖拽收稿队列侧栏分割线可实时更新宽度并持久化，双击恢复默认宽', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => jsonResponse({ items: [], total: 0 })),
    );

    renderStagingPage();

    const resizer = await screen.findByRole('separator', { name: '调整收稿队列侧栏宽度' });
    expect(resizer.getAttribute('aria-valuenow')).toBe(String(STAGING_SIDEBAR_DEFAULT_WIDTH));

    fireEvent.pointerDown(resizer, { button: 0, pointerId: 1, clientX: 336 });
    fireEvent.pointerMove(resizer, { pointerId: 1, clientX: 436 });
    fireEvent.pointerUp(resizer, { pointerId: 1, clientX: 436 });

    expect(useUiStore.getState().stagingSidebarWidth).toBe(436);
    expect(resizer.getAttribute('aria-valuenow')).toBe('436');

    fireEvent.doubleClick(resizer);
    expect(useUiStore.getState().stagingSidebarWidth).toBe(STAGING_SIDEBAR_DEFAULT_WIDTH);
  });

  it('切章期间真数据先行展示两层壳层、120ms 防闪屏按类型/模式同构骨架、非就绪态直显空态且支持悬停预取', async () => {
    const user = userEvent.setup();
    useUiStore.setState({ novelEditorMode: 'paper' });

    const novelUnit = createListItem({
      id: UNIT_36_ID,
      title: '吸血鬼小姐-第二章',
      contentType: ContentType.Novel,
      fileCount: 1,
      keptCount: 1,
      flaggedCount: 0,
      pageCount: null,
      wordCount: 3024,
      totalSize: 12_400,
      previewUrl: null,
    });
    const mangaUnit = createListItem({
      id: UNIT_37_ID,
      title: '拾荒少女-第37话',
      contentType: ContentType.Manga,
      fileCount: 3,
      keptCount: 3,
      flaggedCount: 1,
      pageCount: 3,
      wordCount: null,
      sortHint: 1,
    });
    const promotedUnit = createListItem({
      id: UNIT_38_ID,
      title: '已入库番外',
      contentType: ContentType.Novel,
      status: StagingUnitStatus.Promoted,
      workId: 42,
      workTitle: '拾荒少女',
      fileCount: 1,
      keptCount: 1,
      pageCount: null,
      wordCount: 1200,
      previewUrl: null,
      sortHint: 2,
    });

    const novelDeferred = Promise.withResolvers<Response>();
    const mangaDeferred = Promise.withResolvers<Response>();
    const promotedDeferred = Promise.withResolvers<Response>();
    const detailRequests: Array<string> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = resolveRequestUrl(input);
        const match = UNIT_ID_PATH_RE.exec(url);
        if (match?.[1] !== undefined) {
          detailRequests.push(match[1]);
          if (match[1] === UNIT_36_ID) {
            return novelDeferred.promise;
          }
          if (match[1] === UNIT_37_ID) {
            return mangaDeferred.promise;
          }
          if (match[1] === UNIT_38_ID) {
            return promotedDeferred.promise;
          }
        }
        if (url.includes('/admin/staging-units')) {
          return jsonResponse({ items: [novelUnit, mangaUnit, promotedUnit], total: 3 });
        }
        return jsonResponse({}, 404);
      }),
    );

    renderStagingPage({ ...DEFAULT_STAGING_SEARCH, unitId: UNIT_36_ID });

    // 列表返回后，即便小说详情仍在 pending，顶栏与章节名/字数立即真数据直出且不闪漫画卡片
    const novelPendingBody = await screen.findByTestId('staging-novel-pending-body');
    expect(novelPendingBody.textContent).toContain('吸血鬼小姐-第二章');
    expect(novelPendingBody.textContent).toContain('共 3,024 字');
    expect(screen.getByTestId('novel-editor-pending-blank')).toBeTruthy();
    expect(screen.queryByTestId('novel-editor-skeleton-paper')).toBeNull();
    expect(screen.queryByTestId('staging-manga-skeleton-grid')).toBeNull();

    // 超过 120ms 防闪屏阈值后浮现稿纸线条骨架，加载期切「逐段」立即同构切为段落卡骨架
    expect(await screen.findByTestId('novel-editor-skeleton-paper')).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: '逐段' }));
    expect(screen.getByTestId('novel-editor-skeleton-blocks')).toBeTruthy();

    // 小说详情返回后落位真实编辑画布
    novelDeferred.resolve(
      jsonResponse({
        ...novelUnit,
        requestId: 'req-novel-36',
        files: [],
        novelBlocks: [{ type: 'text', content: '夜色温柔地落在窗台。' }],
        novelImageUrls: {},
      }),
    );
    expect(await screen.findByTestId('cloud-novel-staging-editor')).toBeTruthy();

    // 聚焦侧栏漫画条目应触发意图预取，尚未点击即已发出详情请求
    const mangaItemButton = within(
      screen.getByTestId(`staging-queue-item-${UNIT_37_ID}`),
    ).getByRole('button');
    fireEvent.focus(mangaItemButton);
    await waitFor(() => {
      expect(detailRequests).toContain(UNIT_37_ID);
    });

    // 切至漫画章：立即展示真实页数与疑似尾页提示，120ms 后按真实 fileCount=3 渲染 3 张骨架卡
    await user.click(mangaItemButton);
    const mangaPendingBody = await screen.findByTestId('staging-manga-pending-body');
    expect(mangaPendingBody.textContent).toContain('保留 3 / 3 页');
    expect(mangaPendingBody.textContent).toContain('检测到 1 页疑似汉化组尾页或招募页');
    const mangaSkeletonGrid = await screen.findByTestId('staging-manga-skeleton-grid');
    expect(mangaSkeletonGrid.children).toHaveLength(3);

    // 切至已转正章节：直接展示转正状态视图，不经过内容骨架
    await user.click(
      within(screen.getByTestId(`staging-queue-item-${UNIT_38_ID}`)).getByRole('button'),
    );
    expect(await screen.findByText('该话已转正入库')).toBeTruthy();
    expect(screen.queryByTestId('staging-novel-pending-body')).toBeNull();

    mangaDeferred.resolve(jsonResponse(toUnitDetail(mangaUnit)));
    promotedDeferred.resolve(
      jsonResponse({
        ...promotedUnit,
        requestId: 'req-promoted-38',
        files: [],
        novelBlocks: null,
        novelImageUrls: null,
      }),
    );
  });
});
