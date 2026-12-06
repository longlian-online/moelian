import { render, screen } from '@testing-library/react';
import { BookOpen, Clock, Eye } from 'lucide-react';
import { describe, expect, it } from 'vitest';

import { IconBadge } from '@/components/IconBadge';
import { StatCard, StatCardSkeleton } from '@/components/StatCard';

describe('IconBadge & StatCard', () => {
  it('IconBadge 按 tone 与 size 渲染装饰图标容器', () => {
    const { container } = render(
      <IconBadge className="custom-badge" icon={<Eye />} size="lg" tone="success" />,
    );

    const badge = container.querySelector('.custom-badge');
    expect(badge).toBeTruthy();
    expect(badge?.getAttribute('aria-hidden')).toBe('true');
  });

  it('StatCard 格式化数字指标并展示趋势、进度条与口径提示', () => {
    const { container } = render(
      <div>
        <StatCard
          icon={<Eye />}
          label="作品访问"
          sparkline={{ data: [10, 24, 18, 32], stroke: 'var(--chart-1)' }}
          tone="accent"
          trend={{ direction: 'up', label: '较上周期 +12.4%' }}
          value={32_480}
        />
        <StatCard
          icon={<BookOpen />}
          label="章节读完"
          progress={{ label: '完读率 75.7%', percent: 135 }}
          tone="success"
          value={20_680}
        />
        <StatCard
          footnote={<span>有效采样口径</span>}
          hint="按主站有效活跃时长口径统计"
          icon={<Clock />}
          label="活跃停留"
          tone="neutral"
          trend={{ direction: 'down', label: '-1.2%' }}
          value="06:42"
        />
      </div>,
    );

    expect(screen.getByText('32,480')).toBeTruthy();
    expect(screen.getByText('较上周期 +12.4%')).toBeTruthy();
    expect(screen.getByText('20,680')).toBeTruthy();
    expect(screen.getByText('完读率 75.7%')).toBeTruthy();
    expect(screen.getByText('06:42')).toBeTruthy();
    expect(screen.getByText('-1.2%')).toBeTruthy();
    expect(screen.getByText('有效采样口径')).toBeTruthy();
    expect(screen.getByLabelText('活跃停留口径说明')).toBeTruthy();

    const progressFill = container.querySelector('[style*="scaleX(1)"]');
    expect(progressFill).toBeTruthy();

    const sparklineSvg = container.querySelector('svg[viewBox="0 0 76 26"]');
    expect(sparklineSvg).toBeTruthy();
  });

  it('StatCardSkeleton 渲染与实卡一致的三段结构骨架', () => {
    const { container, rerender } = render(<StatCardSkeleton withSparkline />);
    expect(container.querySelectorAll('.skeleton')).toHaveLength(5);

    rerender(<StatCardSkeleton />);
    expect(container.querySelectorAll('.skeleton')).toHaveLength(4);
  });
});
