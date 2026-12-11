import { render, screen } from '@testing-library/react';
import { createPortal } from 'react-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CHART_COLORS } from '@/components/chart/chart-colors';
import { ChartContainer } from '@/components/chart/ChartContainer';
import { ChartPortalCard } from '@/components/chart/ChartPortalCard';
import { ChartTooltip } from '@/components/chart/ChartTooltip';
import type { ChartTooltipPayloadItem } from '@/components/chart/ChartTooltip';

const TRANSLATE_3D_RE = /^translate3d\(-?\d+px, -?\d+px, 0\)$/;

describe('CHART_COLORS & ChartContainer', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('导出 5 项 CSS 变量色盘常量', () => {
    expect(CHART_COLORS).toEqual([
      'var(--chart-1)',
      'var(--chart-2)',
      'var(--chart-3)',
      'var(--chart-4)',
      'var(--chart-5)',
    ]);
  });

  it('loading 与 empty 状态分别渲染等高骨架与温和空态', () => {
    const { rerender } = render(
      <ChartContainer height={240} loading>
        <div data-testid="chart-body">chart</div>
      </ChartContainer>,
    );

    expect(screen.getByTestId('chart-container-loading')).toBeTruthy();
    expect(screen.queryByTestId('chart-body')).toBeNull();

    rerender(
      <ChartContainer empty emptyTitle="近 7 天暂无阅读" height={240}>
        <div data-testid="chart-body">chart</div>
      </ChartContainer>,
    );

    expect(screen.getByTestId('chart-container-empty')).toBeTruthy();
    expect(screen.getByText('近 7 天暂无阅读')).toBeTruthy();
  });

  it('正常态渲染图表子内容', () => {
    vi.stubGlobal('ResizeObserver', undefined);

    render(
      <ChartContainer height={240}>
        <div data-testid="chart-body">chart-ready</div>
      </ChartContainer>,
    );

    expect(screen.getByTestId('chart-body')).toBeTruthy();
  });
});

describe('ChartPortalCard & ChartTooltip', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('未激活或无数据时不渲染，激活后格式化标题与多系列数值', () => {
    const { rerender } = render(<ChartTooltip active={false} label="12-05" payload={[]} />);
    expect(screen.queryByTestId('chart-tooltip')).toBeNull();

    const samplePayload: Array<ChartTooltipPayloadItem> = [
      { dataKey: 'reads', name: '章节阅读', value: 1280, color: CHART_COLORS[0] },
      { dataKey: 'completes', name: '读完次数', value: 842, color: CHART_COLORS[1] },
    ];

    rerender(
      <ChartTooltip
        active
        label="2026-12-05"
        labelFormatter={(raw) => `日期 ${String(raw)}`}
        payload={samplePayload}
      />,
    );

    expect(screen.getByText('日期 2026-12-05')).toBeTruthy();
    expect(screen.getByText('章节阅读')).toBeTruthy();
    expect(screen.getByText('1,280')).toBeTruthy();
    expect(screen.getByText('读完次数')).toBeTruthy();
    expect(screen.getByText('842')).toBeTruthy();
  });

  it('ChartPortalCard 提供同级 overflow-visible Portal 容器并与 ChartContainer / ChartTooltip 联动定位', () => {
    vi.stubGlobal('ResizeObserver', undefined);

    render(
      <ChartPortalCard
        headerAction={<span data-testid="card-action">近 7 天</span>}
        icon={<span aria-hidden="true">icon</span>}
        portalTestId="demo-chart-portal"
        title="阅读趋势"
        titleSuffix={<span data-testid="card-suffix">日度</span>}
      >
        {(portalContainer) => (
          <ChartContainer height={220}>
            <div data-testid="portal-chart-body">
              {portalContainer !== null
                ? createPortal(
                    <ChartTooltip
                      active
                      coordinate={{ x: 120, y: 80 }}
                      label="12-05"
                      payload={[{ dataKey: 'reads', name: '阅读', value: 320 }]}
                      portal={portalContainer}
                    />,
                    portalContainer,
                  )
                : null}
            </div>
          </ChartContainer>
        )}
      </ChartPortalCard>,
    );

    expect(screen.getByText('阅读趋势')).toBeTruthy();
    expect(screen.getByTestId('card-suffix').textContent).toBe('日度');
    expect(screen.getByTestId('card-action').textContent).toBe('近 7 天');

    const portalHost = screen.getByTestId('demo-chart-portal');
    const tooltip = screen.getByTestId('chart-tooltip');
    expect(portalHost.contains(tooltip)).toBe(true);
    expect(tooltip.style.transform).toMatch(TRANSLATE_3D_RE);
  });
});
