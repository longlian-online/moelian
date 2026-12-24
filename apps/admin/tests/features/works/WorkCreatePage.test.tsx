import { toast } from '@heroui/react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { uploadEngine } from '@/features/upload/engine';
import * as coverCanvas from '@/features/works/cover-canvas';
import { WorkCreatePage } from '@/features/works/WorkCreatePage';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import { AdminWorkCreateBodySchema } from '@moelian/contracts/admin';

import { renderAdminPage } from '../../router-test-helpers';
import { jsonResponse, orpcErrorResponse } from '../auth/auth-test-helpers';
import { resolveRequestUrl, SAMPLE_WORK_TAGS } from './works-test-helpers';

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
            { x: 0, y: 0, width: 278, height: 400 },
          );
        }
      }}
      data-testid="mock-easy-cropper"
    />
  ),
}));

const TITLE_LABEL_RE = /书名/;
const AUTHOR_LABEL_RE = /作者/;
const TAGS_TOGGLE_RE = /作品标签/;
const STAGED_CROP_COVER_RE = /已暂存裁剪封面/;
const GENERATED_COVER_RE = /已生成默认 WebP 封面/;

const renderCreatePageWithRouter = () =>
  renderAdminPage({
    route: 'workCreate',
    component: WorkCreatePage,
    initialUrl: '/works/new',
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

describe('WorkCreatePage', () => {
  it('选图裁剪与生成默认封面阶段零上传；提交时按序直传再原子建书并跳过离开拦截', async () => {
    const user = userEvent.setup();
    const callOrder: Array<string> = [];
    const createdBodies: Array<unknown> = [];

    const createUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:crop-source')
      .mockReturnValueOnce('blob:cropped-cover')
      .mockReturnValueOnce('blob:default-cover-1');
    const revokeUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const croppedFile = new File(['cropped-webp'], 'cover-cropped.webp', { type: 'image/webp' });
    vi.spyOn(uploadEngine, 'prepareAsset').mockResolvedValue({
      file: croppedFile,
      width: 1112,
      height: 1600,
      ext: 'webp',
      mimeType: 'image/webp',
      size: croppedFile.size,
    });

    const generatedFile = new File(['default-webp'], '白夜回声.webp', { type: 'image/webp' });
    const generateSpy = vi
      .spyOn(coverCanvas, 'generateDefaultCoverFile')
      .mockResolvedValue(generatedFile);

    const uploadSpy = vi.spyOn(uploadEngine, 'uploadAsset').mockImplementation(() => {
      callOrder.push('uploadAsset');
      return Promise.resolve({ resourceId: 88, url: 'https://cos.example/put' });
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = resolveRequestUrl(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/admin/tags/all') && method === 'GET') {
          return jsonResponse(SAMPLE_WORK_TAGS);
        }
        if (url.includes('/admin/works') && method === 'POST') {
          callOrder.push('works.create');
          createdBodies.push(typeof init?.body === 'string' ? JSON.parse(init.body) : undefined);
          return jsonResponse({ id: 501 }, 201);
        }
        return jsonResponse({}, 404);
      }),
    );

    const { router } = renderCreatePageWithRouter();

    await screen.findByLabelText(TITLE_LABEL_RE);
    await user.click(screen.getByRole('button', { name: TAGS_TOGGLE_RE }));
    await screen.findByRole('button', { name: '校园' });

    await user.type(screen.getByLabelText(TITLE_LABEL_RE), '白夜回声');
    await user.type(screen.getByLabelText(AUTHOR_LABEL_RE), '星野');

    const rawImage = new File(['raw-png'], 'raw.png', { type: 'image/png' });
    await user.upload(screen.getByLabelText('选择作品封面'), rawImage);
    await screen.findByTestId('mock-easy-cropper');
    await user.click(screen.getByRole('button', { name: '确认裁剪' }));

    await waitFor(() => {
      expect(screen.getByText(STAGED_CROP_COVER_RE)).toBeTruthy();
    });
    expect(uploadSpy).toHaveBeenCalledTimes(0);

    await user.click(screen.getByRole('button', { name: '一键生成默认封面' }));
    await waitFor(() => {
      expect(generateSpy).toHaveBeenCalledWith({ author: '星野', title: '白夜回声' });
    });
    expect(revokeUrlSpy).toHaveBeenCalledWith('blob:cropped-cover');
    expect(uploadSpy).toHaveBeenCalledTimes(0);

    await user.click(screen.getByRole('button', { name: '校园' }));
    await user.click(screen.getByRole('button', { name: 'HE' }));
    await user.click(screen.getByRole('button', { name: '创建作品' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/works/501');
    });

    expect(callOrder).toEqual(['uploadAsset', 'works.create']);
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(uploadSpy.mock.calls[0]?.[0]).toBe(generatedFile);
    expect(uploadSpy.mock.calls[0]?.[1]?.kind).toBe('Cover');
    expect(uploadSpy.mock.calls[0]?.[1]?.profile).toBe('workCover');
    expect(typeof uploadSpy.mock.calls[0]?.[1]?.onProgress).toBe('function');
    expect(uploadSpy.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
    expect(createdBodies[0]).toEqual({
      title: '白夜回声',
      contentType: 'Manga',
      lengthType: 'Short',
      serialStatus: 'Serializing',
      author: '星野',
      group: null,
      description: '',
      coverId: 88,
      tagIds: [1, 10],
    });
    expect(screen.queryByText('离开当前页面？')).toBeNull();
    expect(createUrlSpy).toHaveBeenCalled();
  });

  it('建书遇 WORK_TITLE_CONFLICT 后改名重试直接复用已传 Pending coverId 不重复上传', async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, 'createObjectURL')
      .mockReturnValueOnce('blob:crop-src')
      .mockReturnValueOnce('blob:cropped-cover');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const croppedFile = new File(['cropped-webp'], 'conflict-cropped.webp', { type: 'image/webp' });
    vi.spyOn(uploadEngine, 'prepareAsset').mockResolvedValue({
      file: croppedFile,
      width: 1112,
      height: 1600,
      ext: 'webp',
      mimeType: 'image/webp',
      size: croppedFile.size,
    });

    const uploadSpy = vi
      .spyOn(uploadEngine, 'uploadAsset')
      .mockResolvedValue({ resourceId: 99, url: 'https://cos.example/put' });

    const createdCoverIds: Array<number | null | undefined> = [];
    let createAttempt = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = resolveRequestUrl(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/admin/tags/all') && method === 'GET') {
          return jsonResponse(SAMPLE_WORK_TAGS);
        }
        if (url.includes('/admin/works') && method === 'POST') {
          createAttempt += 1;
          const parsedBody = AdminWorkCreateBodySchema.parse(
            typeof init?.body === 'string' ? JSON.parse(init.body) : {},
          );
          createdCoverIds.push(parsedBody.coverId);
          if (createAttempt === 1) {
            return orpcErrorResponse('WORK_TITLE_CONFLICT');
          }
          return jsonResponse({ id: 502 }, 201);
        }
        return jsonResponse({}, 404);
      }),
    );

    const { router } = renderCreatePageWithRouter();

    await screen.findByLabelText(TITLE_LABEL_RE);
    const titleInput = screen.getByLabelText(TITLE_LABEL_RE);
    await user.type(titleInput, '重名书');
    await user.type(screen.getByLabelText(AUTHOR_LABEL_RE), '作者甲');

    const rawImage = new File(['raw-png'], 'raw.png', { type: 'image/png' });
    await user.upload(screen.getByLabelText('选择作品封面'), rawImage);
    await screen.findByTestId('mock-easy-cropper');
    await user.click(screen.getByRole('button', { name: '确认裁剪' }));
    await waitFor(() => {
      expect(screen.getByText(STAGED_CROP_COVER_RE)).toBeTruthy();
    });

    await user.click(screen.getByRole('button', { name: '创建作品' }));
    await screen.findByText('作品标题重复');
    expect(uploadSpy).toHaveBeenCalledTimes(1);

    await user.type(titleInput, '新篇');
    await user.click(screen.getByRole('button', { name: '创建作品' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/works/502');
    });
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(createdCoverIds).toEqual([99, 99]);
  });

  it('默认封面生成在途被清空取消不会永久卡死 isGenerating；改名后 300ms 内提交会同步重绘最新封面', async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:gen-cover');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const firstFile = new File(['v1'], 'old.webp', { type: 'image/webp' });
    const freshFile = new File(['v2'], 'new.webp', { type: 'image/webp' });
    const firstPending = Promise.withResolvers<File>();
    let callCount = 0;

    const generateSpy = vi
      .spyOn(coverCanvas, 'generateDefaultCoverFile')
      .mockImplementation(({ title }) => {
        callCount += 1;
        if (callCount === 1) {
          return firstPending.promise;
        }
        if (title === '旧书名') {
          return Promise.resolve(firstFile);
        }
        return Promise.resolve(freshFile);
      });

    const uploadSpy = vi
      .spyOn(uploadEngine, 'uploadAsset')
      .mockResolvedValue({ resourceId: 105, url: 'https://cos.example/fresh' });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = resolveRequestUrl(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes('/admin/tags/all') && method === 'GET') {
          return jsonResponse(SAMPLE_WORK_TAGS);
        }
        if (url.includes('/admin/works') && method === 'POST') {
          return jsonResponse({ id: 503 }, 201);
        }
        return jsonResponse({}, 404);
      }),
    );

    const { router } = renderCreatePageWithRouter();

    await screen.findByLabelText(TITLE_LABEL_RE);
    const titleInput = screen.getByLabelText(TITLE_LABEL_RE);
    await user.type(titleInput, '旧书名');
    await user.type(screen.getByLabelText(AUTHOR_LABEL_RE), '作者乙');

    await user.click(screen.getByRole('button', { name: '一键生成默认封面' }));
    await screen.findByText('绘制默认封面…');
    expect(screen.getByRole('button', { name: '上传并裁剪封面' })).toHaveProperty('disabled', true);

    firstPending.resolve(firstFile);
    await screen.findByText(GENERATED_COVER_RE);
    expect(screen.getByRole('button', { name: '更换并裁剪封面' })).toHaveProperty(
      'disabled',
      false,
    );

    // 再次点击重新生成（进入在途）后，在完成前立即点击「清空暂存封面」，验证 isGenerating 立即复位不卡死。
    const cancelledPending = Promise.withResolvers<File>();
    generateSpy.mockImplementationOnce(() => cancelledPending.promise);
    await user.click(screen.getByRole('button', { name: '重新生成默认封面' }));
    await screen.findByText('绘制默认封面…');
    await user.click(screen.getByRole('button', { name: '清空暂存封面' }));
    expect(screen.queryByText('绘制默认封面…')).toBeNull();
    expect(screen.getByRole('button', { name: '上传并裁剪封面' })).toHaveProperty(
      'disabled',
      false,
    );
    cancelledPending.resolve(firstFile);

    // 重新生成一次，随后改名并在 300ms 防抖窗口内提交，验证同步重绘并上传带最新书名的封面。
    await user.click(screen.getByRole('button', { name: '一键生成默认封面' }));
    await screen.findByText(GENERATED_COVER_RE);

    await user.clear(titleInput);
    await user.type(titleInput, '最新书名');
    await user.click(screen.getByRole('button', { name: '创建作品' }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/works/503');
    });
    expect(generateSpy).toHaveBeenLastCalledWith({ author: '作者乙', title: '最新书名' });
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(uploadSpy.mock.calls[0]?.[0]).toBe(freshFile);
  });

  it('脏表单状态下离开页面弹出统一确认弹窗，取消保留草稿，确认则放行离开', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/tags/all')) {
          return jsonResponse(SAMPLE_WORK_TAGS);
        }
        return jsonResponse({}, 404);
      }),
    );

    renderCreatePageWithRouter();

    await screen.findByLabelText(TITLE_LABEL_RE);
    await user.type(screen.getByLabelText(TITLE_LABEL_RE), '未保存草稿');

    await user.click(screen.getByRole('button', { name: '取消' }));
    await screen.findByText('离开当前页面？');

    await user.click(screen.getByRole('button', { name: '继续编辑' }));
    await waitFor(() => {
      expect(screen.queryByText('离开当前页面？')).toBeNull();
    });
    expect(screen.getByLabelText(TITLE_LABEL_RE)).toHaveProperty('value', '未保存草稿');

    await user.click(screen.getByRole('button', { name: '取消' }));
    await screen.findByText('离开当前页面？');

    await user.click(screen.getByRole('button', { name: '放弃并离开' }));
    await screen.findByTestId('route-stub-works');
  });

  it('支持拖拽图片到封面预览区域或上传裁剪按钮打开裁剪弹窗，并拒绝非图片文件', async () => {
    const user = userEvent.setup();
    const toastWarningSpy = vi.spyOn(toast, 'warning').mockImplementation(() => '');
    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:dragged-cover');
    const revokeUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const croppedFile = new File(['cropped-webp'], 'dragged-cropped.webp', { type: 'image/webp' });
    vi.spyOn(uploadEngine, 'prepareAsset').mockResolvedValue({
      file: croppedFile,
      width: 1112,
      height: 1600,
      ext: 'webp',
      mimeType: 'image/webp',
      size: croppedFile.size,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/tags/all')) {
          return jsonResponse(SAMPLE_WORK_TAGS);
        }
        return jsonResponse({}, 404);
      }),
    );

    renderCreatePageWithRouter();
    await screen.findByLabelText(TITLE_LABEL_RE);

    const previewDropzone = screen.getByTestId('cover-preview-dropzone');
    const invalidFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    fireEvent.drop(previewDropzone, {
      dataTransfer: { files: [invalidFile], types: ['Files'] },
    });
    expect(toastWarningSpy).toHaveBeenCalledWith('请拖入 WebP、PNG、JPG 或 AVIF 格式的图片');
    expect(screen.queryByTestId('mock-easy-cropper')).toBeNull();

    const firstImage = new File(['raw-png'], 'preview-drop.png', { type: 'image/png' });
    fireEvent.dragOver(previewDropzone, {
      dataTransfer: { files: [firstImage], types: ['Files'], dropEffect: 'none' },
    });
    expect(screen.getByText('松手裁剪封面')).toBeTruthy();
    fireEvent.drop(previewDropzone, {
      dataTransfer: { files: [firstImage], types: ['Files'] },
    });
    await screen.findByTestId('mock-easy-cropper');
    await user.click(screen.getByRole('button', { name: '确认裁剪' }));
    await screen.findByText(STAGED_CROP_COVER_RE);

    const uploadButton = screen.getByRole('button', { name: '更换并裁剪封面' });
    const secondImage = new File(['raw-webp'], 'button-drop.webp', { type: 'image/webp' });
    fireEvent.drop(uploadButton, {
      dataTransfer: { files: [secondImage], types: ['Files'] },
    });
    await screen.findByTestId('mock-easy-cropper');
    const cropDialog = screen.getByRole('dialog');
    const urlCountBeforeModalDrop = createUrlSpy.mock.calls.length;
    const revokeCountBeforeModalDrop = revokeUrlSpy.mock.calls.length;
    const thirdImage = new File(['raw-png-3'], 'modal-drop.png', { type: 'image/png' });
    fireEvent.drop(cropDialog, {
      dataTransfer: { files: [thirdImage], types: ['Files'] },
    });
    expect(createUrlSpy).toHaveBeenCalledTimes(urlCountBeforeModalDrop);
    expect(revokeUrlSpy).toHaveBeenCalledTimes(revokeCountBeforeModalDrop);

    await user.click(within(cropDialog).getByRole('button', { name: '取消' }));
    await waitFor(() => {
      expect(screen.queryByTestId('mock-easy-cropper')).toBeNull();
    });
  });

  it('已生成默认封面后修改书名并立即拖入图片，不会因自动重绘防抖误关裁剪弹窗', async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:generated-or-crop');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const generateSpy = vi
      .spyOn(coverCanvas, 'generateDefaultCoverFile')
      .mockResolvedValue(new File(['gen'], 'default-cover.webp', { type: 'image/webp' }));

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/tags/all')) {
          return jsonResponse(SAMPLE_WORK_TAGS);
        }
        return jsonResponse({}, 404);
      }),
    );

    renderCreatePageWithRouter();
    await screen.findByLabelText(TITLE_LABEL_RE);

    await user.type(screen.getByLabelText(TITLE_LABEL_RE), '原书名');
    await user.click(screen.getByRole('button', { name: '一键生成默认封面' }));
    await screen.findByText(GENERATED_COVER_RE);
    expect(generateSpy).toHaveBeenCalledTimes(1);

    await user.type(screen.getByLabelText(TITLE_LABEL_RE), '续');
    const droppedImage = new File(['raw-png'], 'custom.png', { type: 'image/png' });
    fireEvent.drop(screen.getByTestId('cover-preview-dropzone'), {
      dataTransfer: { files: [droppedImage], types: ['Files'] },
    });
    await screen.findByTestId('mock-easy-cropper');

    await new Promise((resolve) => {
      setTimeout(resolve, 400);
    });
    expect(screen.getByTestId('mock-easy-cropper')).toBeTruthy();
    expect(generateSpy).toHaveBeenCalledTimes(1);
  });
});
