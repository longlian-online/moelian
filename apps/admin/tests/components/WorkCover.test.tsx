import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { WORK_COVER_ASPECT_RATIO, WorkCover } from '@/components/WorkCover';

describe('WorkCover', () => {
  it('导出 278/400 纸书比例常量并在容器保留比例样式', () => {
    expect(WORK_COVER_ASPECT_RATIO).toBeCloseTo(278 / 400);

    const { container } = render(<WorkCover alt="白夜回声" src="data:image/svg+xml,<svg/>" />);
    const root = container.firstElementChild;
    expect(root?.className).toContain('aspect-[278/400]');
  });

  it('无封面地址时渲染暖调占位图', () => {
    render(<WorkCover alt="无封面作品" src={null} />);

    expect(screen.getByTestId('work-cover-fallback')).toBeTruthy();
    expect(screen.getByText('无封面作品')).toBeTruthy();
    expect(screen.getByText('暂无封面')).toBeTruthy();
  });

  it('图片加载失败时自动回退至占位图，并在更换新 src 后恢复尝试渲染', () => {
    const { rerender } = render(
      <WorkCover alt="断链作品" src="https://invalid.example.test/broken.webp" />,
    );

    const img = screen.getByRole('img', { name: '断链作品' });
    fireEvent.error(img);

    expect(screen.getByTestId('work-cover-fallback')).toBeTruthy();

    rerender(<WorkCover alt="断链作品" src="https://valid.example.test/cover.webp" />);
    expect(screen.queryByTestId('work-cover-fallback')).toBeNull();
    expect(screen.getByRole('img', { name: '断链作品' }).getAttribute('src')).toBe(
      'https://valid.example.test/cover.webp',
    );
  });

  it('支持左上与右上角标槽位', () => {
    render(
      <WorkCover
        alt="带角标封面"
        badgeTopLeft={<span>漫</span>}
        badgeTopRight={<span>草稿</span>}
        src={null}
      />,
    );

    expect(screen.getByText('漫')).toBeTruthy();
    expect(screen.getByText('草稿')).toBeTruthy();
  });
});
