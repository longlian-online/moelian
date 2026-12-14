import { toast } from '@heroui/react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useImageFileDrop } from '@/features/media/useImageFileDrop';

const DropHarness = ({
  isDisabled = false,
  onFile,
}: {
  isDisabled?: boolean;
  onFile: (file: File) => void;
}) => {
  const { isDraggingOver, dropProps } = useImageFileDrop({ isDisabled, onFile });
  return (
    <div data-dragging={String(isDraggingOver)} data-testid="zone" {...dropProps}>
      <span data-testid="inner">drop</span>
    </div>
  );
};

const dropPayload = (files: Array<File>) => ({ dataTransfer: { files, types: ['Files'] } });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useImageFileDrop', () => {
  it('拖入时高亮，松手取首张合规图片并回调；多文件混入非图片时跳过非图片', () => {
    const onFile = vi.fn<(file: File) => void>();
    render(<DropHarness onFile={onFile} />);
    const zone = screen.getByTestId('zone');
    const text = new File(['a'], 'a.txt', { type: 'text/plain' });
    const image = new File(['b'], 'b.png', { type: 'image/png' });

    fireEvent.dragOver(zone, dropPayload([text, image]));
    expect(zone.getAttribute('data-dragging')).toBe('true');

    fireEvent.drop(zone, dropPayload([text, image]));
    expect(zone.getAttribute('data-dragging')).toBe('false');
    expect(onFile).toHaveBeenCalledTimes(1);
    expect(onFile).toHaveBeenCalledWith(image);
  });

  it('无 MIME 或通用/别名 MIME 时按扩展名回退校验，非图片弹出警告且不回调', () => {
    const onFile = vi.fn<(file: File) => void>();
    const warningSpy = vi.spyOn(toast, 'warning').mockImplementation(() => '');
    render(<DropHarness onFile={onFile} />);
    const zone = screen.getByTestId('zone');

    fireEvent.drop(zone, dropPayload([new File(['x'], 'doc.pdf')]));
    expect(onFile).not.toHaveBeenCalled();
    expect(warningSpy).toHaveBeenCalledWith('请拖入 WebP、PNG、JPG 或 AVIF 格式的图片');

    const noMime = new File(['y'], 'cover.webp');
    fireEvent.drop(zone, dropPayload([noMime]));
    expect(onFile).toHaveBeenLastCalledWith(noMime);

    const octetAvif = new File(['z'], 'cover.avif', { type: 'application/octet-stream' });
    fireEvent.drop(zone, dropPayload([octetAvif]));
    expect(onFile).toHaveBeenLastCalledWith(octetAvif);

    const aliasJpg = new File(['w'], 'photo.jpg', { type: 'image/jpg' });
    fireEvent.drop(zone, dropPayload([aliasJpg]));
    expect(onFile).toHaveBeenLastCalledWith(aliasJpg);

    const disguisedTxt = new File(['bad'], 'notes.txt', { type: 'application/octet-stream' });
    fireEvent.drop(zone, dropPayload([disguisedTxt]));
    expect(onFile).toHaveBeenCalledTimes(3);
  });

  it('禁用时不高亮、不回调；拖拽中途切为禁用时立即清除高亮；拖出到子元素不取消高亮', () => {
    const onFile = vi.fn<(file: File) => void>();
    const { rerender } = render(<DropHarness isDisabled onFile={onFile} />);
    const zone = screen.getByTestId('zone');
    const image = new File(['b'], 'b.png', { type: 'image/png' });

    fireEvent.dragOver(zone, dropPayload([image]));
    expect(zone.getAttribute('data-dragging')).toBe('false');
    fireEvent.drop(zone, dropPayload([image]));
    expect(onFile).not.toHaveBeenCalled();

    rerender(<DropHarness onFile={onFile} />);
    fireEvent.dragOver(zone, dropPayload([image]));
    expect(zone.getAttribute('data-dragging')).toBe('true');

    // Happy DOM's DragEvent does not preserve relatedTarget.
    fireEvent(
      zone,
      new MouseEvent('dragleave', { bubbles: true, relatedTarget: screen.getByTestId('inner') }),
    );
    expect(zone.getAttribute('data-dragging')).toBe('true');

    rerender(<DropHarness isDisabled onFile={onFile} />);
    expect(zone.getAttribute('data-dragging')).toBe('false');

    // 不经过中间 dragOver 直接恢复可用时，也不得残留过期高亮。
    rerender(<DropHarness onFile={onFile} />);
    expect(zone.getAttribute('data-dragging')).toBe('false');

    fireEvent.dragOver(zone, dropPayload([image]));
    expect(zone.getAttribute('data-dragging')).toBe('true');
    fireEvent.dragLeave(zone, { relatedTarget: null });
    expect(zone.getAttribute('data-dragging')).toBe('false');
  });
});
