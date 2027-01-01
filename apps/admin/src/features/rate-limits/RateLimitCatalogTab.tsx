import { Button, Card, ListBox, SearchField, Select, Skeleton, Switch } from '@heroui/react';
import {
  Activity,
  AlertTriangle,
  Gauge,
  Layers,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';

import { createDataTableColumnHelper, DataTable } from '@/components/DataTable';
import type { DataTableColumnDef } from '@/components/DataTable';
import { StatCard, StatCardSkeleton } from '@/components/StatCard';
import { StatusBadge } from '@/components/StatusBadge';
import { STUDIO_SELECT_VALUE_CLASS, studioSelectTriggerVariants } from '@/components/studio-select';
import { TableRowActionButton, TableRowActions } from '@/components/TableRowActions';
import { cn } from '@/lib/tv';
import type { AdminRateLimitConfigState, AdminRateLimitLiveBudget } from '@moelian/contracts/admin';
import {
  areRateLimitRulesEqual,
  GLOBAL_DEFAULT_RULE_KEY,
  resolveEffectiveRateLimitRule,
} from '@moelian/contracts/common';
import type {
  DynamicRateLimitConfig,
  RateLimitCatalogEntry,
  RateLimitRule,
  RateLimitRuleSource,
} from '@moelian/contracts/common';

import {
  describeBudgetState,
  describeDomain,
  describeRuleSource,
  formatBudgetSummary,
  formatPerIpSummary,
} from './rate-limit-form';
import { isRateLimitDomainFilter } from './search';
import type { RateLimitDomainFilter } from './search';

export interface RateLimitCatalogTabProps {
  liveState: AdminRateLimitConfigState;
  draftConfig: DynamicRateLimitConfig;
  catalogByKey: ReadonlyMap<string, RateLimitCatalogEntry>;
  searchQuery: string;
  domainFilter: RateLimitDomainFilter;
  budgetOnly: boolean;
  overrideOnly: boolean;
  isSubmitting: boolean;
  onSearchQueryChange: (q: string) => void;
  onDomainFilterChange: (domain: RateLimitDomainFilter) => void;
  onBudgetOnlyChange: (enabled: boolean) => void;
  onOverrideOnlyChange: (enabled: boolean) => void;
  onEditRule: (entry: RateLimitCatalogEntry) => void;
  onToggleRuleEnabled: (entry: RateLimitCatalogEntry, enabled: boolean) => void;
  onRestoreRuleDefault: (entry: RateLimitCatalogEntry) => void;
  onInspectMetrics: (ruleKey: string) => void;
}

interface CatalogRowModel {
  entry: RateLimitCatalogEntry;
  effectiveRule: RateLimitRule;
  effectiveSource: RateLimitRuleSource;
  liveBudget: AdminRateLimitLiveBudget | undefined;
  isDraftModified: boolean;
  hasDraftOverride: boolean;
}

const DOMAIN_FILTER_OPTIONS: ReadonlyArray<{
  readonly value: RateLimitDomainFilter;
  readonly label: string;
}> = [
  { value: 'all', label: '全部接口域' },
  { value: 'public', label: '公开读取 (public)' },
  { value: 'user', label: '读者账号 (user)' },
  { value: 'auth', label: '后台认证 (auth)' },
  { value: 'system', label: '全站系统 (system)' },
];

const SUMMARY_SKELETON_KEYS = ['global', 'coverage', 'budget'] as const;

export const RateLimitCatalogTabSkeleton = () => (
  <div className="studio-skeleton-group space-y-5">
    <div
      className="
        grid grid-cols-1 gap-3.5
        md:grid-cols-3
      "
    >
      {SUMMARY_SKELETON_KEYS.map((key) => (
        <StatCardSkeleton key={key} />
      ))}
    </div>
    <Card className="gap-3 border border-border/80 bg-surface p-4">
      <Skeleton className="h-8 w-full rounded-xl" />
      <Skeleton className="h-72 w-full rounded-xl" />
    </Card>
  </div>
);

const columnHelper = createDataTableColumnHelper<CatalogRowModel>();

interface CatalogColumnsContext {
  isSubmitting: boolean;
  onEditRule: (entry: RateLimitCatalogEntry) => void;
  onToggleRuleEnabled: (entry: RateLimitCatalogEntry, enabled: boolean) => void;
  onRestoreRuleDefault: (entry: RateLimitCatalogEntry) => void;
  onInspectMetrics: (ruleKey: string) => void;
}

const createCatalogColumns = ({
  isSubmitting,
  onEditRule,
  onToggleRuleEnabled,
  onRestoreRuleDefault,
  onInspectMetrics,
}: CatalogColumnsContext): Array<DataTableColumnDef<CatalogRowModel>> =>
  columnHelper.columns([
    columnHelper.display({
      id: 'rule',
      header: '策略与绑定接口',
      meta: { skeleton: 'title-sub' },
      cell: ({ row }) => {
        const { entry } = row.original;
        const domainMeta = describeDomain(entry.domain);
        return (
          <div className="flex min-w-0 flex-col gap-1 py-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-foreground">{entry.label}</span>
              <StatusBadge tone={domainMeta.tone}>{domainMeta.shortLabel}</StatusBadge>
              {entry.featured && entry.ruleKey !== GLOBAL_DEFAULT_RULE_KEY ? (
                <StatusBadge tone="accent">重点防护</StatusBadge>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-2xs text-muted">
              <span>{entry.ruleKey}</span>
              {entry.routes.slice(0, 2).map((route) => (
                <span
                  key={`${route.method}:${route.path}`}
                  className="
                    inline-flex items-center gap-1 rounded-sm border border-border/65
                    bg-surface-secondary/60 px-1.5 py-px text-foreground/85
                  "
                >
                  <strong className="text-accent">{route.method}</strong>
                  <span>{route.path}</span>
                </span>
              ))}
              {entry.routes.length > 2 ? (
                <span className="text-2xs text-muted">+{entry.routes.length - 2} 路由</span>
              ) : null}
            </div>
          </div>
        );
      },
    }),
    columnHelper.display({
      id: 'source',
      header: '配置来源',
      meta: { width: '104px', skeleton: 'badge' },
      cell: ({ row }) => {
        const badge = describeRuleSource(
          row.original.effectiveSource,
          row.original.isDraftModified,
        );
        return (
          <StatusBadge
            className="whitespace-nowrap"
            dot={row.original.isDraftModified}
            tone={badge.tone}
          >
            {badge.label}
          </StatusBadge>
        );
      },
    }),
    columnHelper.display({
      id: 'perIp',
      header: '单 IP 规则',
      meta: { width: '188px', skeleton: 'text' },
      cell: ({ row }) => {
        const { effectiveRule, entry } = row.original;
        return (
          <span
            className={cn(
              'text-xs whitespace-nowrap tabular-nums',
              effectiveRule.enabled ? 'font-medium text-foreground' : 'text-muted',
            )}
          >
            {formatPerIpSummary(effectiveRule, entry.unit)}
          </span>
        );
      },
    }),
    columnHelper.display({
      id: 'budget',
      header: '全站小时预算',
      meta: { width: '216px', skeleton: 'text' },
      cell: ({ row }) => {
        const { effectiveRule, entry, liveBudget } = row.original;
        if (!effectiveRule.globalHourlyBudget?.enabled) {
          return <span className="text-xs text-muted">未启用</span>;
        }
        const stateMeta = liveBudget ? describeBudgetState(liveBudget.budgetState) : null;
        return (
          <div className="flex flex-col gap-0.5 tabular-nums">
            <div className="flex items-center gap-1.5">
              {liveBudget && stateMeta ? (
                <StatusBadge dot tone={stateMeta.tone}>
                  {liveBudget.currentHourRequests.toLocaleString('zh-CN')} /{' '}
                  {liveBudget.softLimit.toLocaleString('zh-CN')}
                </StatusBadge>
              ) : null}
            </div>
            <span className="text-2xs text-muted">
              {formatBudgetSummary(effectiveRule, entry.unit)}
            </span>
          </div>
        );
      },
    }),
    columnHelper.display({
      id: 'enabled',
      header: '启用',
      meta: { align: 'center', width: '76px', skeleton: 'badge' },
      cell: ({ row }) => {
        const { entry, effectiveRule } = row.original;
        return (
          <Switch
            aria-label={`切换 ${entry.label} 限流开关`}
            isDisabled={isSubmitting}
            isSelected={effectiveRule.enabled}
            size="sm"
            onChange={(selected) => onToggleRuleEnabled(entry, selected)}
          >
            <Switch.Content>
              <Switch.Control>
                <Switch.Thumb />
              </Switch.Control>
            </Switch.Content>
          </Switch>
        );
      },
    }),
    columnHelper.display({
      id: 'actions',
      header: '操作',
      meta: { align: 'right', width: '188px', skeleton: 'actions' },
      cell: ({ row }) => {
        const { entry, hasDraftOverride } = row.original;
        return (
          <TableRowActions>
            {hasDraftOverride ? (
              <TableRowActionButton
                ariaLabel={`恢复 ${entry.label} 默认规则`}
                isDisabled={isSubmitting}
                tooltip="清除覆写并恢复默认规则"
                onPress={() => onRestoreRuleDefault(entry)}
              >
                <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              </TableRowActionButton>
            ) : null}
            <TableRowActionButton
              ariaLabel={`查看 ${entry.label} 流量复盘`}
              onPress={() => onInspectMetrics(entry.ruleKey)}
            >
              <Activity aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              <span>复盘</span>
            </TableRowActionButton>
            <TableRowActionButton
              ariaLabel={`配置 ${entry.label} 限流策略`}
              isDisabled={isSubmitting}
              onPress={() => onEditRule(entry)}
            >
              <SlidersHorizontal aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
              <span>配置</span>
            </TableRowActionButton>
          </TableRowActions>
        );
      },
    }),
  ]);

export const RateLimitCatalogTab = ({
  liveState,
  draftConfig,
  catalogByKey,
  searchQuery,
  domainFilter,
  budgetOnly,
  overrideOnly,
  isSubmitting,
  onSearchQueryChange,
  onDomainFilterChange,
  onBudgetOnlyChange,
  onOverrideOnlyChange,
  onEditRule,
  onToggleRuleEnabled,
  onRestoreRuleDefault,
  onInspectMetrics,
}: RateLimitCatalogTabProps) => {
  const liveBudgetByKey = new Map(liveState.liveBudgets.map((item) => [item.ruleKey, item]));

  const allRows: Array<CatalogRowModel> = liveState.catalog.map((entry) => {
    const baselineResolved = resolveEffectiveRateLimitRule(
      entry.ruleKey,
      liveState.config,
      catalogByKey,
    );
    const draftResolved = resolveEffectiveRateLimitRule(entry.ruleKey, draftConfig, catalogByKey);
    const isDraftModified =
      !areRateLimitRulesEqual(baselineResolved.rule, draftResolved.rule) ||
      entry.ruleKey in liveState.config.overrides !== entry.ruleKey in draftConfig.overrides;

    return {
      entry,
      effectiveRule: draftResolved.rule,
      effectiveSource: draftResolved.source,
      liveBudget: liveBudgetByKey.get(entry.ruleKey),
      isDraftModified,
      hasDraftOverride: entry.ruleKey in draftConfig.overrides,
    };
  });

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredRows = allRows.filter((row) => {
    if (domainFilter !== 'all' && row.entry.domain !== domainFilter) {
      return false;
    }
    if (budgetOnly && !row.effectiveRule.globalHourlyBudget?.enabled) {
      return false;
    }
    if (overrideOnly && !row.hasDraftOverride && !row.isDraftModified) {
      return false;
    }
    if (normalizedQuery.length > 0) {
      const haystacks = [
        row.entry.ruleKey,
        row.entry.label,
        ...row.entry.routes.map((route) => `${route.method} ${route.path} ${route.summary}`),
      ];
      if (!haystacks.some((text) => text.toLowerCase().includes(normalizedQuery))) {
        return false;
      }
    }
    return true;
  });

  const globalEntry = catalogByKey.get(GLOBAL_DEFAULT_RULE_KEY);
  const globalEffective = resolveEffectiveRateLimitRule(
    GLOBAL_DEFAULT_RULE_KEY,
    draftConfig,
    catalogByKey,
  );
  const explicitCount = liveState.catalog.filter(
    (item) => item.ruleKey !== GLOBAL_DEFAULT_RULE_KEY && item.hasExplicitDefault,
  ).length;
  const overrideCount = Object.keys(draftConfig.overrides).length;
  const topBudget = liveState.liveBudgets[0];
  const topBudgetMeta = topBudget ? describeBudgetState(topBudget.budgetState) : null;
  const topBudgetPercent =
    topBudget && topBudget.softLimit > 0
      ? Math.min(100, Math.round((topBudget.currentHourRequests / topBudget.softLimit) * 100))
      : 0;
  const alertBudgets = liveState.liveBudgets.filter(
    (item) => item.budgetState === 'degraded' || item.budgetState === 'hard_blocked',
  );

  const columns = createCatalogColumns({
    isSubmitting,
    onEditRule,
    onToggleRuleEnabled,
    onRestoreRuleDefault,
    onInspectMetrics,
  });

  return (
    <div className="space-y-4">
      <div
        className="
          grid grid-cols-1 gap-3.5
          md:grid-cols-3
        "
      >
        <StatCard
          footnote={
            <div className="flex w-full items-center justify-between gap-2">
              <span>所有未独立覆写的普通接口自动继承</span>
              {globalEntry ? (
                <Button
                  isDisabled={isSubmitting}
                  size="sm"
                  type="button"
                  variant="ghost"
                  onPress={() => onEditRule(globalEntry)}
                >
                  调整兜底
                </Button>
              ) : null}
            </div>
          }
          hint="修改全站默认兜底（global.default）后，所有未单独声明或覆写的受管接口同步生效。"
          icon={<ShieldCheck strokeWidth={1.75} />}
          label="全站默认兜底（global.default）"
          tone="accent"
          value={formatPerIpSummary(globalEffective.rule, '次')}
        />

        <StatCard
          footnote={`契约显式声明 ${explicitCount} 项 · 独立覆写 ${overrideCount} 项 · 后台管理端点已自动豁免`}
          hint="策略目录启动期由 @moelian/contracts 的 OpenAPI 与 rateLimit 元数据自动采集，零手工维护。"
          icon={<Layers strokeWidth={1.75} />}
          label="受管限流策略目录"
          tone="neutral"
          value={`${liveState.catalog.length} 条策略`}
        />

        <StatCard
          footnote={
            topBudget && topBudgetMeta ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusBadge dot tone={topBudgetMeta.tone}>
                  {topBudgetMeta.label}
                </StatusBadge>
                <span>
                  {topBudget.label} · 24h 拦截 {topBudget.blocked24h.toLocaleString('zh-CN')} 次
                </span>
              </div>
            ) : (
              '点击任意策略进入抽屉即可按需开启全站小时预算保护'
            )
          }
          hint="展示当前开启全站小时预算保护的策略中，本小时使用水位最高的一项。"
          icon={<Gauge strokeWidth={1.75} />}
          label="小时预算最高水位"
          progress={
            topBudget
              ? {
                  percent: topBudgetPercent,
                  label: `本小时 ${topBudget.currentHourRequests.toLocaleString('zh-CN')} / 软红线 ${topBudget.softLimit.toLocaleString('zh-CN')} ${topBudget.unit}`,
                }
              : undefined
          }
          tone={topBudgetMeta?.tone ?? 'neutral'}
          value={
            topBudget
              ? `${topBudget.currentHourRequests.toLocaleString('zh-CN')} ${topBudget.unit}`
              : '未开启'
          }
        />
      </div>

      {alertBudgets.length > 0 ? (
        <output
          className="
            flex items-start gap-2.5 rounded-xl border border-warning/35 bg-warning-soft/45 px-4
            py-3 text-xs/relaxed text-warning-soft-foreground
          "
        >
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
          <div>
            <span className="font-semibold">实时小时预算告警：</span>
            {alertBudgets.map((item, idx) => (
              <span key={item.ruleKey}>
                {idx > 0 ? '；' : ''}
                {item.label} 当前小时已达 {item.currentHourRequests.toLocaleString('zh-CN')}{' '}
                {item.unit}（
                {item.budgetState === 'hard_blocked'
                  ? '硬熔断保护中'
                  : `已软降级至 ${item.degradedPerIpLimit} ${item.unit}/IP`}
                ）
              </span>
            ))}
          </div>
        </output>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <SearchField
            aria-label="搜索策略名称、策略键或接口路径"
            className="
              w-64
              sm:w-76
            "
            value={searchQuery}
            variant="secondary"
            onChange={onSearchQueryChange}
          >
            <SearchField.Group className="h-8 min-h-8">
              <SearchField.SearchIcon />
              <SearchField.Input
                className="text-xs"
                maxLength={64}
                placeholder="搜索策略名、ruleKey 或 /public/..."
              />
              <SearchField.ClearButton />
            </SearchField.Group>
          </SearchField>

          <Select
            aria-label="按接口域筛选策略"
            className="w-40"
            value={domainFilter}
            variant="secondary"
            onChange={(value) => {
              if (isRateLimitDomainFilter(value)) {
                onDomainFilterChange(value);
              }
            }}
          >
            <Select.Trigger className={studioSelectTriggerVariants({ size: 'sm' })}>
              <Select.Value className={STUDIO_SELECT_VALUE_CLASS} />
              <Select.Indicator />
            </Select.Trigger>
            <Select.Popover>
              <ListBox>
                {DOMAIN_FILTER_OPTIONS.map((option) => (
                  <ListBox.Item key={option.value} id={option.value} textValue={option.label}>
                    {option.label}
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                ))}
              </ListBox>
            </Select.Popover>
          </Select>

          <Button
            aria-pressed={budgetOnly}
            size="sm"
            type="button"
            variant={budgetOnly ? 'primary' : 'secondary'}
            onPress={() => onBudgetOnlyChange(!budgetOnly)}
          >
            仅看小时预算
          </Button>

          <Button
            aria-pressed={overrideOnly}
            size="sm"
            type="button"
            variant={overrideOnly ? 'primary' : 'secondary'}
            onPress={() => onOverrideOnlyChange(!overrideOnly)}
          >
            仅看覆写/变更
          </Button>
        </div>

        <span className="text-xs text-muted tabular-nums">
          显示 {filteredRows.length} / {allRows.length} 条策略
        </span>
      </div>

      <DataTable
        ariaLabel="动态限流策略目录"
        columns={columns}
        data={filteredRows}
        density="compact"
        emptyDescription="调整搜索关键词或清空域筛选条件后重试。"
        emptyTitle="没有匹配的限流策略"
        getRowId={(row) => row.entry.ruleKey}
        loading={false}
        tableClassName="min-w-235"
      />
    </div>
  );
};
