import { toast } from '@heroui/react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CoverCropDialog } from '@/features/media/CoverCropDialog';
import { uploadEngine } from '@/features/upload/engine';

const MOCK_CROP_PIXELS = { x: 12, y: 24, width: 1112, height: 1600 };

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
          onCropComplete?.({ x: 0, y: 0, width: 100, height: 100 }, MOCK_CROP_PIXELS);
        }
      }}
      data-testid="mock-easy-cropper"
    />
  ),
}));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('CoverCropDialog', () => {
  it('确认裁剪时将原图、profile、裁剪区与旋转角交给 uploadEngine.prepareAsset 并回传压缩结果', async () => {
    const user = userEvent.setup();
    const sourceFile = new File(['raw-png'], 'cover.png', { type: 'image/png' });
    const preparedFile = new File(['webp-bytes'], 'cover-cropped.webp', { type: 'image/webp' });
    const prepareSpy = vi.spyOn(uploadEngine, 'prepareAsset').mockResolvedValue({
      file: preparedFile,
      width: 1112,
      height: 1600,
      ext: 'webp',
      mimeType: 'image/webp',
      size: preparedFile.size,
    });
    const onConfirm = vi.fn<(file: File) => void>();
    const onCancel = vi.fn<() => void>();

    render(
      <CoverCropDialog
        aspect={278 / 400}
        compressionProfile="workCover"
        cropShape="rect"
        imageSrc="blob:crop-preview"
        open
        sourceFile={sourceFile}
        title="裁剪作品封面（278:400）"
        onCancel={onCancel}
        onConfirm={onConfirm}
      />,
    );

    await screen.findByTestId('mock-easy-cropper');
    await user.click(screen.getByRole('button', { name: '右转 90°' }));
    await user.click(screen.getByRole('button', { name: '确认裁剪' }));

    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledWith(preparedFile);
    });
    expect(prepareSpy).toHaveBeenCalledExactlyOnceWith(sourceFile, {
      profile: 'workCover',
      crop: MOCK_CROP_PIXELS,
      rotation: 90,
    });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('prepareAsset 失败时恢复非 processing 状态并经格式化提示错误', async () => {
    const user = userEvent.setup();
    const sourceFile = new File(['raw-png'], 'bad.png', { type: 'image/png' });
    vi.spyOn(uploadEngine, 'prepareAsset').mockRejectedValue(
      new Error('文件魔数校验未通过，仅支持 WebP、PNG、JPG、AVIF 格式图片'),
    );
    const toastDangerSpy = vi.spyOn(toast, 'danger').mockImplementation(() => '');
    const onConfirm = vi.fn<(file: File) => void>();
    const onCancel = vi.fn<() => void>();

    render(
      <CoverCropDialog
        aspect={1}
        compressionProfile="adminAvatar"
        cropShape="round"
        imageSrc="blob:avatar-preview"
        open
        sourceFile={sourceFile}
        title="裁剪头像"
        onCancel={onCancel}
        onConfirm={onConfirm}
      />,
    );

    await screen.findByTestId('mock-easy-cropper');
    await user.click(screen.getByRole('button', { name: '确认裁剪' }));

    await waitFor(() => {
      expect(toastDangerSpy).toHaveBeenCalledWith(
        '文件魔数校验未通过，仅支持 WebP、PNG、JPG、AVIF 格式图片',
      );
    });
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '确认裁剪' })).toHaveProperty('disabled', false);

    await user.click(screen.getByRole('button', { name: '取消' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('prepareAsset 因会话重置被中止时静默恢复状态，不弹出危险提示', async () => {
    const user = userEvent.setup();
    const sourceFile = new File(['raw-png'], 'cover.png', { type: 'image/png' });
    vi.spyOn(uploadEngine, 'prepareAsset').mockRejectedValue(
      new DOMException('会话已重置', 'AbortError'),
    );
    const toastDangerSpy = vi.spyOn(toast, 'danger').mockImplementation(() => '');
    const onConfirm = vi.fn<(file: File) => void>();

    render(
      <CoverCropDialog
        aspect={278 / 400}
        compressionProfile="workCover"
        cropShape="rect"
        imageSrc="blob:abort-preview"
        open
        sourceFile={sourceFile}
        title="裁剪作品封面（278:400）"
        onCancel={() => {}}
        onConfirm={onConfirm}
      />,
    );

    await screen.findByTestId('mock-easy-cropper');
    await user.click(screen.getByRole('button', { name: '确认裁剪' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '确认裁剪' })).toHaveProperty('disabled', false);
    });
    expect(onConfirm).not.toHaveBeenCalled();
    expect(toastDangerSpy).not.toHaveBeenCalled();
  });
});
