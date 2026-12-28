import { toast } from '@heroui/react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TAGS_PAGE_SIZE, TagsSearchSchema } from '@/features/tags/search';
import { TagsPage } from '@/features/tags/TagsPage';
import { uploadEngine } from '@/features/upload/engine';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import type { AdminTagListItem, AdminWorkListItem } from '@moelian/contracts/admin';
import { APP_ERRORS } from '@moelian/contracts/errors';

import { renderAdminPage } from '../../router-test-helpers';
import { jsonResponse, orpcErrorResponse } from '../auth/auth-test-helpers';

vi.mock('react-easy-crop', () => ({
  default: ({
    onCropComplete,
  }: {
    onCropComplete?: (
      area: { x: number; y: number; width: number; height: number },
      areaPixels: { x: number; y: number; width: number; height: number },
    ) => void;
  }) => (
    <div
      ref={(node) => {
        if (node !== null && node.dataset.reported !== 'true') {
          node.dataset.reported = 'true';
          onCropComplete?.(
            { x: 0, y: 0, width: 100, height: 100 },
            { x: 0, y: 0, width: 400, height: 300 },
          );
        }
      }}
      data-testid="mock-easy-cropper"
    />
  ),
}));

const GENRE_TAG: AdminTagListItem = {
  id: 1,
  kind: 'Genre',
  name: '校园',
  coverId: 10,
  coverUrl: 'https://cdn.moelian.test/tag-1.webp',
  workTotal: 3,
  createdAt: '2026-11-01T08:00:00.000Z',
  updatedAt: '2026-11-10T10:30:00.000Z',
};

const ENDING_TAG: AdminTagListItem = {
  id: 2,
  kind: 'Ending',
  name: 'HE',
  coverId: null,
  coverUrl: null,
  workTotal: 0,
  createdAt: '2026-11-02T08:00:00.000Z',
  updatedAt: '2026-11-12T12:00:00.000Z',
};

const SAMPLE_WORK_WITH_OLD_ENDING: AdminWorkListItem = {
  id: 101,
  title: '白夜回声',
  author: '星野',
  group: null,
  contentType: 'Manga',
  lengthType: 'Long',
  serialStatus: 'Serializing',
  status: 'Published',
  description: '',
  coverUrl: null,
  tags: [
    { id: 1, name: '校园', kind: 'Genre' },
    { id: 9, name: 'BE', kind: 'Ending' },
  ],
  publishedChapterCount: 5,
  totalChapterCount: 5,
  readyDraftChapterCount: 0,
  classificationCount: 2,
  viewCount: 100,
  chapterViewCount: 50,
  publishedAt: '2026-11-01T08:00:00.000Z',
  lastChapterPublishedAt: '2026-11-05T08:00:00.000Z',
  createdAt: '2026-11-01T08:00:00.000Z',
  updatedAt: '2026-11-05T08:00:00.000Z',
};

const SAMPLE_WORK_BOUND_TO_HE: AdminWorkListItem = {
  ...SAMPLE_WORK_WITH_OLD_ENDING,
  id: 102,
  title: '星尘协奏',
  tags: [{ id: 2, name: 'HE', kind: 'Ending' }],
};

const resolveRequestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') {
    return input;
  }
  return input instanceof URL ? input.toString() : input.url;
};

const parseRequestBody = (init?: RequestInit): unknown =>
  typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;

const renderTagsView = (initialUrl = '/tags') =>
  renderAdminPage({
    route: 'tags',
    component: TagsPage,
    initialUrl,
  });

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

describe('TagsSearchSchema', () => {
  it('校验合法参数（含数字/布尔 q），并将非法 kind、超长 q 或非正整数 page 回退至安全默认值', () => {
    expect(TAGS_PAGE_SIZE).toBe(20);
    expect(TagsSearchSchema.parse({ kind: 'Ending', q: '  HE  ', page: '2' })).toEqual({
      kind: 'Ending',
      q: 'HE',
      page: 2,
    });
    expect(TagsSearchSchema.parse({ q: 123 })).toEqual({
      kind: 'all',
      q: '123',
      page: 1,
    });
    expect(TagsSearchSchema.parse({ q: true })).toEqual({
      kind: 'all',
      q: 'true',
      page: 1,
    });
    expect(TagsSearchSchema.parse({ kind: 'InvalidKind', q: 'a'.repeat(65), page: '-3' })).toEqual({
      kind: 'all',
      q: undefined,
      page: 1,
    });
    expect(TagsSearchSchema.parse({ q: '   ' })).toEqual({
      kind: 'all',
      q: undefined,
      page: 1,
    });
  });
});

describe('TagsPage', () => {
  it('新建无封面标签不上传，拖入封面并裁剪后仅在提交时上传', async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:tag-cover');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const croppedFile = new File(['webp'], 'tag-cropped.webp', { type: 'image/webp' });
    vi.spyOn(uploadEngine, 'prepareAsset').mockResolvedValue({
      file: croppedFile,
      width: 800,
      height: 600,
      ext: 'webp',
      mimeType: 'image/webp',
      size: croppedFile.size,
    });
    const uploadSpy = vi
      .spyOn(uploadEngine, 'uploadAsset')
      .mockResolvedValue({ resourceId: 77, url: 'https://cos.test/tag-cover' });

    const createdPayloads: Array<unknown> = [];
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = resolveRequestUrl(input);
      if (url.includes('/admin/tags') && (!init?.method || init.method === 'GET')) {
        return jsonResponse({ items: [GENRE_TAG, ENDING_TAG], total: 2 });
      }
      if (url.includes('/admin/tags') && init?.method === 'POST') {
        createdPayloads.push(parseRequestBody(init));
        return jsonResponse({ id: 99 }, 201);
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderTagsView();
    expect(await screen.findByText('校园')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '新建标签' }));
    await user.type(screen.getByLabelText('标签名称'), '治愈');
    await user.click(screen.getByRole('button', { name: '创建标签' }));

    await waitFor(() => {
      expect(createdPayloads).toHaveLength(1);
    });
    expect(createdPayloads[0]).toEqual({ name: '治愈', kind: 'Genre' });
    expect(uploadSpy).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '新建标签' }));
    await user.type(screen.getByLabelText('标签名称'), '奇幻');
    fireEvent.drop(screen.getByTestId('tag-cover-dropzone'), {
      dataTransfer: {
        types: ['Files'],
        files: [new File(['raw'], 'fantasy.png', { type: 'image/png' })],
      },
    });
    await user.click(await screen.findByRole('button', { name: '确认裁剪' }));
    expect(uploadSpy).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '创建标签' }));
    await waitFor(() => {
      expect(createdPayloads).toHaveLength(2);
    });
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(uploadSpy.mock.calls[0]?.[0]).toBe(croppedFile);
    expect(uploadSpy.mock.calls[0]?.[1]?.kind).toBe('Cover');
    expect(uploadSpy.mock.calls[0]?.[1]?.profile).toBe('tagCover');
    expect(typeof uploadSpy.mock.calls[0]?.[1]?.onProgress).toBe('function');
    expect(uploadSpy.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
    expect(createdPayloads[1]).toEqual({ name: '奇幻', kind: 'Genre', coverId: 77 });
  });

  it('带封面提交遇 TAG_CONFLICT 重试时复用已上传 coverId，不重复直传遗留孤儿对象', async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:tag-retry-cover');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const croppedFile = new File(['webp'], 'retry-cropped.webp', { type: 'image/webp' });
    vi.spyOn(uploadEngine, 'prepareAsset').mockResolvedValue({
      file: croppedFile,
      width: 800,
      height: 600,
      ext: 'webp',
      mimeType: 'image/webp',
      size: croppedFile.size,
    });
    const uploadSpy = vi
      .spyOn(uploadEngine, 'uploadAsset')
      .mockResolvedValue({ resourceId: 88, url: 'https://cos.test/retry-cover' });

    const createdPayloads: Array<unknown> = [];
    let postAttempt = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/tags') && (!init?.method || init.method === 'GET')) {
          return jsonResponse({ items: [GENRE_TAG], total: 1 });
        }
        if (url.includes('/admin/tags') && init?.method === 'POST') {
          postAttempt += 1;
          createdPayloads.push(parseRequestBody(init));
          if (postAttempt === 1) {
            return orpcErrorResponse('TAG_CONFLICT');
          }
          return jsonResponse({ id: 100 }, 201);
        }
        return jsonResponse({});
      }),
    );

    renderTagsView();
    expect(await screen.findByText('校园')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '新建标签' }));
    await user.type(screen.getByLabelText('标签名称'), '校园');
    await user.upload(
      screen.getByLabelText('选择标签封面'),
      new File(['raw'], 'retry.png', { type: 'image/png' }),
    );
    await user.click(await screen.findByRole('button', { name: '确认裁剪' }));
    await user.click(screen.getByRole('button', { name: '创建标签' }));

    expect(await screen.findByText(APP_ERRORS.TAG_CONFLICT.message)).toBeTruthy();
    expect(uploadSpy).toHaveBeenCalledTimes(1);

    const nameInput = screen.getByLabelText('标签名称');
    await user.clear(nameInput);
    await user.type(nameInput, '校园日常');
    await user.click(screen.getByRole('button', { name: '创建标签' }));

    await waitFor(() => {
      expect(createdPayloads).toHaveLength(2);
    });
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(createdPayloads[1]).toEqual({ name: '校园日常', kind: 'Genre', coverId: 88 });
  });

  it('workTotal > 0 锁定 kind 且禁用删除按钮；workTotal === 0 捕获 TAG_KIND_LOCKED 与 TAG_IN_USE 兜底', async () => {
    const user = userEvent.setup();
    const toastWarningSpy = vi.spyOn(toast, 'warning');
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = resolveRequestUrl(input);
      if (url.includes('/admin/tags') && (!init?.method || init.method === 'GET')) {
        return jsonResponse({ items: [GENRE_TAG, ENDING_TAG], total: 2 });
      }
      if (url.includes('/admin/tags/2') && init?.method === 'PUT') {
        return orpcErrorResponse('TAG_KIND_LOCKED');
      }
      if (url.includes('/admin/tags/2') && init?.method === 'DELETE') {
        return orpcErrorResponse('TAG_IN_USE');
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderTagsView();
    expect(await screen.findByText('校园')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '标签 校园 更多操作' }));
    const disabledDeleteItem = await screen.findByRole('menuitem', { name: '删除标签' });
    expect(disabledDeleteItem.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('仍有 3 部关联作品，请先解绑')).toBeTruthy();

    await user.click(screen.getByRole('menuitem', { name: '编辑标签' }));
    expect(await screen.findByText('已有关联作品（3 部），不可变更分类类型')).toBeTruthy();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }));
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: '编辑标签' })).toBeNull();
    });

    await user.click(screen.getByRole('button', { name: '标签 HE 更多操作' }));
    await user.click(await screen.findByRole('menuitem', { name: '编辑标签' }));
    await user.click(await screen.findByRole('button', { name: '保存修改' }));
    expect(await screen.findByText(APP_ERRORS.TAG_KIND_LOCKED.message)).toBeTruthy();
    expect(toastWarningSpy).toHaveBeenCalledWith(APP_ERRORS.TAG_KIND_LOCKED.message);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }));
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: '编辑标签' })).toBeNull();
    });

    await user.click(screen.getByRole('button', { name: '标签 HE 更多操作' }));
    await user.click(await screen.findByRole('menuitem', { name: '删除标签' }));
    await user.click(await screen.findByRole('button', { name: '确认删除' }));
    await waitFor(() => {
      expect(toastWarningSpy).toHaveBeenCalledWith(APP_ERRORS.TAG_IN_USE.message);
    });
  });

  it('TagWorksDialog 对 Ending 标签展示互斥替换警告并按增量差集提交 syncWorks', async () => {
    const user = userEvent.setup();
    let syncPayload: unknown = null;
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = resolveRequestUrl(input);
      if (url.includes('/admin/tags/2/works') && init?.method === 'PATCH') {
        syncPayload = parseRequestBody(init);
        return jsonResponse({ added: 1, removed: 1 });
      }
      if (url.includes('/admin/works')) {
        return jsonResponse({
          items: [SAMPLE_WORK_WITH_OLD_ENDING, SAMPLE_WORK_BOUND_TO_HE],
          total: 2,
        });
      }
      if (url.includes('/admin/tags')) {
        return jsonResponse({ items: [GENRE_TAG, ENDING_TAG], total: 2 });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderTagsView();
    expect(await screen.findByText('HE')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '关联标签 HE 的作品' }));

    expect(
      await screen.findByText(
        '「HE」为结局标签，为作品绑定此标签时将原子替换目标作品原有的其他结局标签。',
      ),
    ).toBeTruthy();
    expect(await screen.findByText('白夜回声')).toBeTruthy();
    expect(screen.getByText('当前结局：BE')).toBeTruthy();

    await user.click(screen.getByRole('checkbox', { name: '切换《白夜回声》关联状态' }));
    expect(screen.getByText('将替换为 HE')).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: '切换《星尘协奏》关联状态' }));

    await user.click(screen.getByRole('button', { name: '保存关联变更' }));
    await waitFor(() => {
      expect(syncPayload).not.toBeNull();
    });
    expect(syncPayload).toEqual({
      bindings: [
        { workId: 101, bound: true },
        { workId: 102, bound: false },
      ],
    });
  });
});
