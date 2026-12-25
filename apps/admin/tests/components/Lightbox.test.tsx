import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Lightbox } from '@/components/Lightbox';
import type { LightboxImageItem } from '@/components/Lightbox';

const SAMPLE_ITEMS: Array<LightboxImageItem> = [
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
  initialOpen?: boolean;
  items?: Array<LightboxImageItem>;
  showVirtualThumbnails?: boolean;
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

  it('开启 showVirtualThumbnails 后展示虚拟缩略图条并优先渲染 thumbnailSrc 且支持点击跳转', async () => {
    const user = userEvent.setup();
    const itemsWithThumbs: Array<LightboxImageItem> = [
      {
        id: 'p1',
        src: 'https://storage.moelian.longlian.online/ExtractManga/w1/000001.webp?token=raw1&t=100',
        thumbnailSrc:
          'https://storage.moelian.longlian.online/ExtractManga/w1/000001.webp!manga_thumb?token=thumb1&t=100',
        alt: '第 1 页',
        title: '001.webp',
      },
      {
        id: 'p2',
        src: 'https://storage.moelian.longlian.online/ExtractManga/w1/000002.webp?token=raw2&t=100',
        thumbnailSrc:
          'https://storage.moelian.longlian.online/ExtractManga/w1/000002.webp!manga_thumb?token=thumb2&t=100',
        alt: '第 2 页',
        title: '002.webp',
      },
    ];
    render(<LightboxHarness items={itemsWithThumbs} showVirtualThumbnails />);

    const strip = await screen.findByTestId('lightbox-virtual-thumbnails');
    const stageImg = screen.getByTestId('lightbox-stage-frame').querySelector('img');
    const stripImgs = strip.querySelectorAll('img');
    expect(stageImg?.getAttribute('src')).toBe(itemsWithThumbs[0]?.src);
    expect(stripImgs[0]?.getAttribute('src')).toBe(itemsWithThumbs[0]?.thumbnailSrc);

    await user.click(screen.getByRole('button', { name: '跳转到第 2 页' }));
    expect(screen.getByTestId('lightbox-counter').textContent).toBe('2 / 2');
  });

  it('按舞台可用尺寸与 0°/90°/180°/270° 旋转角等比拟合竖页与横页并同步交换视觉外框', async () => {
    // 禁用 happy-dom 默认 0x0 ResizeObserver，稳定落在默认舞台尺寸 920x600 下验证几何拟合。
    vi.stubGlobal('ResizeObserver', undefined);
    const user = userEvent.setup();
    render(<LightboxHarness />);

    const image = await screen.findByRole('img', { name: '第 1 页' });
    const stageFrame = screen.getByTestId('lightbox-stage-frame');

    const loadNaturalSize = (width: number, height: number): void => {
      Object.defineProperty(image, 'naturalWidth', { configurable: true, value: width });
      Object.defineProperty(image, 'naturalHeight', { configurable: true, value: height });
      fireEvent.load(image);
    };

    // 竖页 1000x2000 在 920x600 舞台下：0°/180° 贴高 -> 300x600；90°/270° 贴宽 -> 渲染 460x920、视觉框 920x460。
    loadNaturalSize(1000, 2000);
    expect(image.style.width).toBe('300px');
    expect(image.style.height).toBe('600px');
    expect(stageFrame.style.width).toBe('300px');
    expect(stageFrame.style.height).toBe('600px');

    await user.click(screen.getByRole('button', { name: '顺时针旋转 90°' }));
    expect(image.style.width).toBe('460px');
    expect(image.style.height).toBe('920px');
    expect(stageFrame.style.width).toBe('920px');
    expect(stageFrame.style.height).toBe('460px');

    await user.click(screen.getByRole('button', { name: '顺时针旋转 90°' }));
    expect(image.style.width).toBe('300px');
    expect(image.style.height).toBe('600px');
    expect(stageFrame.style.width).toBe('300px');
    expect(stageFrame.style.height).toBe('600px');

    await user.click(screen.getByRole('button', { name: '顺时针旋转 90°' }));
    expect(image.style.width).toBe('460px');
    expect(image.style.height).toBe('920px');
    expect(stageFrame.style.width).toBe('920px');
    expect(stageFrame.style.height).toBe('460px');

    // 逆时针归 0° 后再测横页 1840x920：0° 贴宽 -> 920x460；逆时针 -90°(270°) 贴高 -> 渲染 600x300、视觉框 300x600。
    await user.click(screen.getByRole('button', { name: '重置视图' }));
    loadNaturalSize(1840, 920);
    expect(image.style.width).toBe('920px');
    expect(image.style.height).toBe('460px');
    expect(stageFrame.style.width).toBe('920px');
    expect(stageFrame.style.height).toBe('460px');

    await user.click(screen.getByRole('button', { name: '逆时针旋转 90°' }));
    expect(image.style.width).toBe('600px');
    expect(image.style.height).toBe('300px');
    expect(stageFrame.style.width).toBe('300px');
    expect(stageFrame.style.height).toBe('600px');
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});
