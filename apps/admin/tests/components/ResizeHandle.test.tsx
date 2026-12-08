import { fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { ResizeHandle } from '@/components/ResizeHandle';
import type { ResizeEdge } from '@/components/ResizeHandle';

interface HarnessProps {
  readonly edge?: ResizeEdge;
  readonly initialValue?: number;
  readonly defaultValue?: number;
  readonly min?: number;
  readonly max?: number;
  readonly minSiblingSize?: number;
  readonly useExplicitContainerRef?: boolean;
  readonly onCommit?: (nextSize: number) => void;
  readonly onResizingChange?: (resizing: boolean) => void;
}

const ResizeHarness = ({
  edge = 'right',
  initialValue = 336,
  defaultValue = 336,
  min = 260,
  max = 560,
  minSiblingSize,
  useExplicitContainerRef = false,
  onCommit,
  onResizingChange,
}: HarnessProps) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState(initialValue);

  return (
    <div ref={containerRef} data-testid="split-container">
      <ResizeHandle
        aria-label="调整面板尺寸"
        containerRef={useExplicitContainerRef ? containerRef : undefined}
        cssVar="--pane-size"
        defaultValue={defaultValue}
        edge={edge}
        max={max}
        min={min}
        minSiblingSize={minSiblingSize}
        testId="resize-handle"
        value={size}
        onCommit={(nextSize) => {
          setSize(nextSize);
          onCommit?.(nextSize);
        }}
        onResizingChange={onResizingChange}
      />
    </div>
  );
};

describe('ResizeHandle', () => {
  it('水平拖拽期间直接写入 CSS 变量且仅在松手时提交最终宽度，并锁定与恢复 body 光标', () => {
    const onCommit = vi.fn<(nextSize: number) => void>();
    const onResizingChange = vi.fn<(resizing: boolean) => void>();
    render(<ResizeHarness onCommit={onCommit} onResizingChange={onResizingChange} />);

    const container = screen.getByTestId('split-container');
    const handle = screen.getByRole('separator', { name: '调整面板尺寸' });

    expect(handle.getAttribute('aria-orientation')).toBe('vertical');
    expect(handle.getAttribute('aria-valuenow')).toBe('336');
    expect(container.style.getPropertyValue('--pane-size')).toBe('336px');

    fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 336, clientY: 100 });
    expect(handle.hasAttribute('data-resizing')).toBe(true);
    expect(onResizingChange).toHaveBeenLastCalledWith(true);
    expect(document.body.style.cursor).toBe('col-resize');
    expect(document.body.style.userSelect).toBe('none');

    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 436, clientY: 100 });
    expect(container.style.getPropertyValue('--pane-size')).toBe('436px');
    expect(onCommit).not.toHaveBeenCalled();

    // 超出最大值时夹紧到 max=560
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 900, clientY: 100 });
    expect(container.style.getPropertyValue('--pane-size')).toBe('560px');

    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 900, clientY: 100 });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(560);
    expect(onResizingChange).toHaveBeenLastCalledWith(false);
    expect(handle.hasAttribute('data-resizing')).toBe(false);
    expect(document.body.style.cursor).toBe('');
    expect(document.body.style.userSelect).toBe('');
  });

  it('支持 left / bottom / top 其余三边方向、符号与 aria-orientation', () => {
    const leftCommit = vi.fn<(nextSize: number) => void>();
    const { unmount: unmountLeft } = render(
      <ResizeHarness edge="left" initialValue={320} onCommit={leftCommit} />,
    );
    const leftHandle = screen.getByRole('separator', { name: '调整面板尺寸' });
    expect(leftHandle.getAttribute('aria-orientation')).toBe('vertical');
    fireEvent.pointerDown(leftHandle, { button: 0, pointerId: 2, clientX: 600 });
    fireEvent.pointerMove(leftHandle, { pointerId: 2, clientX: 550 });
    fireEvent.pointerUp(leftHandle, { pointerId: 2, clientX: 550 });
    expect(leftCommit).toHaveBeenCalledWith(370);
    unmountLeft();

    const bottomCommit = vi.fn<(nextSize: number) => void>();
    const { unmount: unmountBottom } = render(
      <ResizeHarness
        defaultValue={200}
        edge="bottom"
        initialValue={200}
        max={400}
        min={120}
        onCommit={bottomCommit}
      />,
    );
    const bottomHandle = screen.getByRole('separator', { name: '调整面板尺寸' });
    expect(bottomHandle.getAttribute('aria-orientation')).toBe('horizontal');
    fireEvent.pointerDown(bottomHandle, { button: 0, pointerId: 3, clientY: 200 });
    expect(document.body.style.cursor).toBe('row-resize');
    fireEvent.pointerMove(bottomHandle, { pointerId: 3, clientY: 260 });
    fireEvent.pointerUp(bottomHandle, { pointerId: 3, clientY: 260 });
    expect(bottomCommit).toHaveBeenCalledWith(260);
    unmountBottom();

    const topCommit = vi.fn<(nextSize: number) => void>();
    render(
      <ResizeHarness
        defaultValue={200}
        edge="top"
        initialValue={200}
        max={400}
        min={120}
        onCommit={topCommit}
      />,
    );
    const topHandle = screen.getByRole('separator', { name: '调整面板尺寸' });
    expect(topHandle.getAttribute('aria-orientation')).toBe('horizontal');
    fireEvent.pointerDown(topHandle, { button: 0, pointerId: 4, clientY: 400 });
    fireEvent.pointerMove(topHandle, { pointerId: 4, clientY: 340 });
    fireEvent.pointerUp(topHandle, { pointerId: 4, clientY: 340 });
    expect(topCommit).toHaveBeenCalledWith(260);
  });

  it('窄容器触发 minSiblingSize 动态上限时从真实渲染宽起拖无死区，且单纯点击不覆盖原偏好', () => {
    const onCommit = vi.fn<(nextSize: number) => void>();
    render(<ResizeHarness initialValue={540} minSiblingSize={480} onCommit={onCommit} />);

    const container = screen.getByTestId('split-container');
    Object.defineProperty(container, 'clientWidth', { configurable: true, value: 980 });
    const handle = screen.getByRole('separator', { name: '调整面板尺寸' });

    // 单纯按下松手未拖动时，保留已存的大屏偏好 540
    fireEvent.pointerDown(handle, { button: 0, pointerId: 5, clientX: 500 });
    fireEvent.pointerUp(handle, { pointerId: 5, clientX: 500 });
    expect(onCommit).not.toHaveBeenCalled();
    expect(container.style.getPropertyValue('--pane-size')).toBe('540px');

    // 向左拖 10px 时应从实际受限宽 500px 直接减至 490px（而非从 540px 产生死区）
    fireEvent.pointerDown(handle, { button: 0, pointerId: 6, clientX: 500 });
    fireEvent.pointerMove(handle, { pointerId: 6, clientX: 490 });
    expect(container.style.getPropertyValue('--pane-size')).toBe('490px');
    fireEvent.pointerUp(handle, { pointerId: 6, clientX: 490 });
    expect(onCommit).toHaveBeenCalledWith(490);
  });

  it('拖拽中途按 Escape 或触发 pointercancel 时回滚尺寸并不提交', () => {
    const onCommit = vi.fn<(nextSize: number) => void>();
    render(<ResizeHarness initialValue={336} onCommit={onCommit} />);

    const container = screen.getByTestId('split-container');
    const handle = screen.getByRole('separator', { name: '调整面板尺寸' });

    fireEvent.pointerDown(handle, { button: 0, pointerId: 7, clientX: 336 });
    fireEvent.pointerMove(handle, { pointerId: 7, clientX: 450 });
    expect(container.style.getPropertyValue('--pane-size')).toBe('450px');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(handle.hasAttribute('data-resizing')).toBe(false);
    expect(container.style.getPropertyValue('--pane-size')).toBe('336px');
    expect(onCommit).not.toHaveBeenCalled();

    fireEvent.pointerDown(handle, { button: 0, pointerId: 8, clientX: 336 });
    fireEvent.pointerMove(handle, { pointerId: 8, clientX: 420 });
    fireEvent.pointerCancel(handle, { pointerId: 8 });
    expect(container.style.getPropertyValue('--pane-size')).toBe('336px');
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('支持双击复位、键盘步进/极值/复位，并忽略右键按下', () => {
    const onCommit = vi.fn<(nextSize: number) => void>();
    render(<ResizeHarness defaultValue={336} initialValue={420} onCommit={onCommit} />);

    const handle = screen.getByRole('separator', { name: '调整面板尺寸' });

    fireEvent.pointerDown(handle, { button: 2, pointerId: 9, clientX: 420 });
    expect(handle.hasAttribute('data-resizing')).toBe(false);

    fireEvent.doubleClick(handle);
    expect(onCommit).toHaveBeenLastCalledWith(336);

    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(onCommit).toHaveBeenLastCalledWith(352);

    fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true });
    expect(onCommit).toHaveBeenLastCalledWith(400);

    fireEvent.keyDown(handle, { key: 'Home' });
    expect(onCommit).toHaveBeenLastCalledWith(260);

    fireEvent.keyDown(handle, { key: 'End' });
    expect(onCommit).toHaveBeenLastCalledWith(560);

    fireEvent.keyDown(handle, { key: 'Enter' });
    expect(onCommit).toHaveBeenLastCalledWith(336);
  });

  it('显式传入祖先 containerRef 时首帧也能正确同步 CSS 变量', () => {
    render(<ResizeHarness initialValue={410} useExplicitContainerRef />);

    const container = screen.getByTestId('split-container');
    expect(container.style.getPropertyValue('--pane-size')).toBe('410px');
  });
});
