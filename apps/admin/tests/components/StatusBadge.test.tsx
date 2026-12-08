import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { StatusBadge } from '@/components/StatusBadge';
import type { StatusBadgeTone } from '@/components/StatusBadge';

const ALL_TONES: ReadonlyArray<{ readonly tone: StatusBadgeTone; readonly label: string }> = [
  { tone: 'neutral', label: '草稿' },
  { tone: 'accent', label: '连载中' },
  { tone: 'success', label: '已上架' },
  { tone: 'warning', label: '待发布' },
  { tone: 'danger', label: '上传失败' },
];

describe('StatusBadge', () => {
  it('渲染全部语义 tone 与可读标签文本', () => {
    render(
      <div>
        {ALL_TONES.map(({ tone, label }) => (
          <StatusBadge key={tone} dot tone={tone}>
            {label}
          </StatusBadge>
        ))}
      </div>,
    );

    for (const { label } of ALL_TONES) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(document.querySelectorAll('[data-slot="status-dot"]').length).toBe(ALL_TONES.length);
  });

  it('未启用 dot 时不渲染状态圆点，支持前置图标', () => {
    render(
      <StatusBadge icon={<span data-testid="badge-icon">★</span>} tone="accent">
        重点推荐
      </StatusBadge>,
    );

    expect(screen.getByText('重点推荐')).toBeTruthy();
    expect(screen.getByTestId('badge-icon')).toBeTruthy();
    expect(document.querySelector('[data-slot="status-dot"]')).toBeNull();
  });
});
