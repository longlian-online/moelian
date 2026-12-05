import { Button, Card, Tooltip as HeroTooltip, toast } from '@heroui/react';
import {
  Activity,
  BookOpen,
  ChartColumn,
  CircleCheck,
  Clock,
  Copy,
  Eye,
  Inbox,
  Info,
  Loader,
  Mail,
  TrendingUp,
  UserRound,
} from 'lucide-react';
import { LayoutGroup } from 'motion/react';
import { useState } from 'react';
import { Area, AreaChart, CartesianGrid, Tooltip, XAxis, YAxis } from 'recharts';

import { CHART_COLORS, ChartContainer } from '@/components/ChartContainer';
import { ChartTooltip } from '@/components/ChartTooltip';
import { IconBadge } from '@/components/IconBadge';
import { MotionIndicator } from '@/components/motion/MotionIndicator';
import { StatCard } from '@/components/StatCard';
import { StatusBadge } from '@/components/StatusBadge';

import { MOCK_FEEDBACK_LETTERS, MOCK_TREND_SERIES } from './mock-data';

type ChartViewState = 'ready' | 'loading' | 'empty';

const CHART_MODE_TABS: ReadonlyArray<{
  readonly value: ChartViewState;
  readonly label: string;
  readonly icon: typeof Activity;
}> = [
  { value: 'ready', label: '正常', icon: Activity },
  { value: 'loading', label: '骨架', icon: Loader },
  { value: 'empty', label: '空态', icon: Inbox },
];

export const PlaygroundChartSection = () => {
  const [chartState, setChartState] = useState<ChartViewState>('ready');
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null);

  return (
    <section className="flex scroll-mt-20 flex-col gap-4" id="section-overview">
      <div className="flex items-center gap-2.5">
        <IconBadge icon={<ChartColumn strokeWidth={1.75} />} size="sm" tone="accent" />
        <h2 className="text-lg font-semibold text-foreground">今日书房</h2>
        <StatusBadge tone="neutral">近 14 日</StatusBadge>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          icon={<Eye strokeWidth={1.75} />}
          label="作品访问"
          tone="accent"
          trend={{ direction: 'up', label: '较上周期 +12.4%' }}
          value={32_480}
        />
        <StatCard
          icon={<BookOpen strokeWidth={1.75} />}
          label="章节阅读"
          progress={{ label: '漫画占比 68%', percent: 68 }}
          tone="accent"
          value={27_330}
        />
        <StatCard
          icon={<CircleCheck strokeWidth={1.75} />}
          label="章节读完"
          progress={{ label: '平均完读率 75.7%', percent: 75.7 }}
          tone="success"
          value={20_680}
        />
        <StatCard
          hint="按主站 moelian.site_stay 有效活跃时长口径统计，自动剔除后台标签页挂机时间。"
          icon={<Clock strokeWidth={1.75} />}
          label="活跃停留"
          tone="neutral"
          trend={{ direction: 'flat', label: '较上周持平' }}
          value="06:42"
        />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="relative lg:col-span-8">
          <Card className="overflow-hidden border border-border/80 bg-surface">
            <Card.Header className="flex flex-row flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <IconBadge icon={<TrendingUp strokeWidth={1.75} />} size="sm" tone="accent" />
                <div className="flex items-center gap-1.5">
                  <Card.Title>阅读与完读趋势</Card.Title>
                  <HeroTooltip delay={150}>
                    <HeroTooltip.Trigger
                      aria-label="图表边界提示说明"
                      className="inline-flex size-4 items-center justify-center rounded-full text-muted/75 transition-colors hover:text-foreground"
                    >
                      <Info aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                    </HeroTooltip.Trigger>
                    <HeroTooltip.Content showArrow>
                      <HeroTooltip.Arrow />
                      <p className="max-w-60 text-xs leading-relaxed">
                        悬停最左或最右数据点可检验 Tooltip 经 portal 浮出卡片边界且零裁切。
                      </p>
                    </HeroTooltip.Content>
                  </HeroTooltip>
                </div>
              </div>

              <LayoutGroup id="playground-chart-mode">
                <div
                  aria-label="图表状态切换"
                  className="inline-flex rounded-xl border border-border/80 bg-surface-secondary p-1"
                  role="tablist"
                >
                  {CHART_MODE_TABS.map((tab) => {
                    const Icon = tab.icon;
                    const active = chartState === tab.value;
                    return (
                      <button
                        key={tab.value}
                        aria-selected={active}
                        className={`relative inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                          active ? 'text-foreground' : 'text-muted hover:text-foreground'
                        }`}
                        role="tab"
                        type="button"
                        onClick={() => setChartState(tab.value)}
                      >
                        {active ? (
                          <MotionIndicator
                            className="absolute inset-0 rounded-lg bg-surface shadow-xs"
                            layoutId="playground-chart-mode-pill"
                          />
                        ) : null}
                        <span className="relative z-10 inline-flex items-center gap-1">
                          <Icon aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                          <span>{tab.label}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </LayoutGroup>
            </Card.Header>
            <Card.Content>
              <ChartContainer
                empty={chartState === 'empty'}
                emptyDescription="当前时间段尚无阅读采样，试试切换到正常状态。"
                emptyTitle="暂无阅读趋势"
                height={264}
                loading={chartState === 'loading'}
              >
                <AreaChart
                  data={[...MOCK_TREND_SERIES]}
                  margin={{ top: 10, right: 12, left: -12, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="studioReadsFill" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor={CHART_COLORS[0]} stopOpacity={0.28} />
                      <stop offset="100%" stopColor={CHART_COLORS[0]} stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="studioCompletesFill" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor={CHART_COLORS[1]} stopOpacity={0.26} />
                      <stop offset="100%" stopColor={CHART_COLORS[1]} stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    stroke="var(--chart-grid)"
                    strokeDasharray="3 3"
                    vertical={false}
                  />
                  <XAxis
                    axisLine={false}
                    dataKey="shortDate"
                    minTickGap={16}
                    stroke="var(--chart-axis)"
                    tick={{ fontSize: 12 }}
                    tickLine={false}
                  />
                  <YAxis
                    axisLine={false}
                    stroke="var(--chart-axis)"
                    tick={{ fontSize: 12 }}
                    tickLine={false}
                  />
                  <Tooltip
                    content={<ChartTooltip labelFormatter={(label) => `2026-${String(label)}`} />}
                    portal={portalContainer}
                  />
                  <Area
                    dataKey="reads"
                    fill="url(#studioReadsFill)"
                    name="章节阅读"
                    stroke={CHART_COLORS[0]}
                    strokeWidth={2}
                    type="monotone"
                  />
                  <Area
                    dataKey="completes"
                    fill="url(#studioCompletesFill)"
                    name="章节读完"
                    stroke={CHART_COLORS[1]}
                    strokeWidth={2}
                    type="monotone"
                  />
                </AreaChart>
              </ChartContainer>
            </Card.Content>
          </Card>

          <div
            ref={setPortalContainer}
            className="pointer-events-none absolute inset-0 z-30 overflow-visible"
            data-testid="chart-tooltip-portal"
          />
        </div>

        <Card
          className="scroll-mt-20 border border-border/80 bg-surface lg:col-span-4"
          id="section-feedback"
        >
          <Card.Header className="flex flex-row items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <IconBadge icon={<Mail strokeWidth={1.75} />} size="sm" tone="accent" />
              <Card.Title>最新读者来信</Card.Title>
            </div>
            <StatusBadge tone="accent">{MOCK_FEEDBACK_LETTERS.length} 封</StatusBadge>
          </Card.Header>
          <Card.Content className="flex flex-col gap-3">
            {MOCK_FEEDBACK_LETTERS.map((letter) => (
              <div
                key={letter.id}
                className="rounded-xl border border-border/70 bg-background/70 p-3.5"
              >
                <p className="text-sm leading-relaxed text-foreground">{letter.content}</p>
                <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-muted">
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Clock aria-hidden="true" className="size-3 opacity-75" strokeWidth={1.75} />
                    <time>{letter.createdAt}</time>
                  </span>
                  {letter.contact !== null ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onPress={() => toast.success(`已复制联系方式：${letter.contact}`)}
                    >
                      <Copy aria-hidden="true" className="size-3" strokeWidth={1.75} />
                      复制
                    </Button>
                  ) : (
                    <span className="inline-flex items-center gap-1">
                      <UserRound
                        aria-hidden="true"
                        className="size-3 opacity-75"
                        strokeWidth={1.75}
                      />
                      <span>匿名</span>
                    </span>
                  )}
                </div>
              </div>
            ))}
          </Card.Content>
        </Card>
      </div>
    </section>
  );
};
