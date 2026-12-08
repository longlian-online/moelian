import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import { Lightbox } from '@/components/Lightbox';
import type { LightboxImageItem } from '@/components/Lightbox';

const SAMPLE_ITEMS: ReadonlyArray<LightboxImageItem> = [
  {
    id: 'p1',
    src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"/>',
    alt: '第 1 页',
    title: '001.webp',
  },
  {
    id: 'p2',
    src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"/>',
    alt: '第 2 页',
    title: '002.webp',
  },
];

const LightboxHarness = ({
  initialOpen = true,
  items = SAMPLE_ITEMS,
  showVirtualThumbnails,
}: {
  readonly initialOpen?: boolean;
  readonly items?: ReadonlyArray<LightboxImageItem>;
  readonly showVirtualThumbnails?: boolean;
}) => {
  const [open, setOpen] = useState(initialOpen);
  const [index, setIndex] = useState(0);

  return (
    <div>
      <span data-testid="open-state">{open ? 'open' : 'closed'}</span>
      <Lightbox
        index={index}
        items={items}
        open={open}
        showVirtualThumbnails={showVirtualThumbnails}
        onIndexChange={setIndex}
        onOpenChange={setOpen}
      />
    </div>
  );
};

describe('Lightbox', () => {
  it('支持按钮与键盘翻页、缩放、90 度旋转和重置', async () => {
    const user = userEvent.setup();
    render(<LightboxHarness />);

    expect(await screen.findByTestId('lightbox-counter')).toBeTruthy();
    expect(screen.getByTestId('lightbox-counter').textContent).toBe('1 / 2');
    expect(screen.getByTestId('lightbox-zoom-value').textContent).toBe('100%');
    expect(screen.getByTestId('lightbox-rotation-value').textContent).toBe('0°');

    await user.click(screen.getByRole('button', { name: '放大' }));
    expect(screen.getByTestId('lightbox-zoom-value').textContent).toBe('125%');

    await user.click(screen.getByRole('button', { name: '顺时针旋转 90°' }));
    expect(screen.getByTestId('lightbox-rotation-value').textContent).toBe('90°');

    fireEvent.keyDown(window, { key: 'r' });
    expect(screen.getByTestId('lightbox-rotation-value').textContent).toBe('180°');

    fireEvent.keyDown(window, { key: '0' });
    expect(screen.getByTestId('lightbox-zoom-value').textContent).toBe('100%');
    expect(screen.getByTestId('lightbox-rotation-value').textContent).toBe('0°');

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByTestId('lightbox-counter').textContent).toBe('2 / 2');

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByTestId('lightbox-counter').textContent).toBe('1 / 2');

    await user.click(screen.getByRole('button', { name: '关闭灯箱' }));
    expect(screen.getByTestId('open-state').textContent).toBe('closed');
  });

  it('图片加载失败时呈现温和错误兜底', async () => {
    render(<LightboxHarness />);

    const image = await screen.findByRole('img', { name: '第 1 页' });
    fireEvent.error(image);

    expect(screen.getByTestId('lightbox-fallback')).toBeTruthy();
    expect(screen.getByText('图片加载失败')).toBeTruthy();
    expect(screen.queryByTestId('lightbox-virtual-thumbnails')).toBeNull();
  });

  it('开启 showVirtualThumbnails 后展示虚拟缩略图条并支持点击跳转', async () => {
    const user = userEvent.setup();
    render(<LightboxHarness showVirtualThumbnails />);

    expect(await screen.findByTestId('lightbox-virtual-thumbnails')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '跳转到第 2 页' }));
    expect(screen.getByTestId('lightbox-counter').textContent).toBe('2 / 2');
  });
});
