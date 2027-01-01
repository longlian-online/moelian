import {
  Button,
  Description,
  Drawer,
  FieldError,
  Input,
  Label,
  NumberField,
  Separator,
  Switch,
  TextField,
} from '@heroui/react';
import { RotateCcw, Shield, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';

import { FormAlertBanner } from '@/components/FormAlertBanner';
import { IconBadge } from '@/components/IconBadge';
import { StatusBadge } from '@/components/StatusBadge';
import { useDialogOpenSession } from '@/hooks/useDialogOpenSession';
import { cn } from '@/lib/tv';
import {
  areRateLimitRulesEqual,
  DEFAULT_RATE_LIMIT_MESSAGE,
  GLOBAL_DEFAULT_RULE_KEY,
  RATE_LIMIT_RULE_BOUNDS,
} from '@moelian/contracts/common';
import type {
  GlobalHourlyBudget,
  RateLimitCatalogEntry,
  RateLimitRule,
  RateLimitRuleSource,
} from '@moelian/contracts/common';

import {
  DEFAULT_HOURLY_BUDGET_TEMPLATE,
  describeDomain,
  formatBudgetSummary,
  formatPerIpSummary,
  validateRateLimitRuleDraft,
} from './rate-limit-form';

export interface RateLimitRuleDrawerProps {
  isOpen: boolean;
  entry: RateLimitCatalogEntry | null;
  effectiveRule: RateLimitRule | null;
  effectiveSource: RateLimitRuleSource;
  hasOverride: boolean;
  fallbackGlobalRule: RateLimitRule;
  isSubmitting: boolean;
  onOpenChange: (open: boolean) => void;
  onApplyRule: (entry: RateLimitCatalogEntry, nextRule: RateLimitRule) => void;
  onRestoreDefault: (entry: RateLimitCatalogEntry) => void;
}

interface RuleNumberInputProps {
  name: string;
  label: string;
  helperTag: string;
  value: number;
  minValue: number;
  maxValue: number;
  step: number;
  isDisabled: boolean;
  errorText: string | null;
  onChange: (nextValue: number) => void;
}

const RuleNumberInput = ({
  name,
  label,
  helperTag,
  value,
  minValue,
  maxValue,
  step,
  isDisabled,
  errorText,
  onChange,
}: RuleNumberInputProps) => (
  <NumberField
    formatOptions={{ useGrouping: false }}
    fullWidth
    isDisabled={isDisabled}
    isInvalid={errorText !== null}
    maxValue={maxValue}
    minValue={minValue}
    name={name}
    step={step}
    value={value}
    variant="secondary"
    onChange={(nextValue) => {
      if (Number.isFinite(nextValue)) {
        onChange(nextValue);
      }
    }}
  >
    <Label className="text-xs whitespace-nowrap">{label}</Label>
    <NumberField.Group className="h-9 grid-cols-[2rem_1fr_2rem]! border border-border/65 bg-surface-secondary/70">
      <NumberField.DecrementButton
        className="
          w-8 border-border/55 text-muted
          hover:text-foreground
        "
      />
      <NumberField.Input className="px-2 text-center text-sm font-medium" />
      <NumberField.IncrementButton
        className="
          w-8 border-border/55 text-muted
          hover:text-foreground
        "
      />
    </NumberField.Group>
    <Description className="text-2xs tabular-nums">{helperTag}</Description>
    {errorText !== null ? <FieldError>{errorText}</FieldError> : null}
  </NumberField>
);

interface DrawerBodyProps {
  entry: RateLimitCatalogEntry;
  initialRule: RateLimitRule;
  effectiveSource: RateLimitRuleSource;
  hasOverride: boolean;
  fallbackGlobalRule: RateLimitRule;
  isSubmitting: boolean;
  onClose: () => void;
  onApplyRule: (entry: RateLimitCatalogEntry, nextRule: RateLimitRule) => void;
  onRestoreDefault: (entry: RateLimitCatalogEntry) => void;
}

const RuleDrawerBody = ({
  entry,
  initialRule,
  effectiveSource,
  hasOverride,
  fallbackGlobalRule,
  isSubmitting,
  onClose,
  onApplyRule,
  onRestoreDefault,
}: DrawerBodyProps) => {
  const [enabled, setEnabled] = useState(initialRule.enabled);
  const [windowSeconds, setWindowSeconds] = useState(initialRule.perIp.windowSeconds);
  const [maxRequests, setMaxRequests] = useState(initialRule.perIp.maxRequests);
  const [blockSeconds, setBlockSeconds] = useState(initialRule.perIp.blockSeconds);

  const initialBudget = initialRule.globalHourlyBudget;
  const [budgetEnabled, setBudgetEnabled] = useState(Boolean(initialBudget?.enabled));
  const [softLimit, setSoftLimit] = useState(
    initialBudget?.softLimit ?? DEFAULT_HOURLY_BUDGET_TEMPLATE.softLimit,
  );
  const [degradedPerIpLimit, setDegradedPerIpLimit] = useState(
    initialBudget?.degradedPerIpLimit ??
      Math.min(initialRule.perIp.maxRequests, DEFAULT_HOURLY_BUDGET_TEMPLATE.degradedPerIpLimit),
  );
  const [hardLimitEnabled, setHardLimitEnabled] = useState(
    initialBudget ? initialBudget.hardLimit !== null : true,
  );
  const [hardLimit, setHardLimit] = useState(
    initialBudget?.hardLimit ?? DEFAULT_HOURLY_BUDGET_TEMPLATE.hardLimit,
  );
  const [message, setMessage] = useState(initialRule.message ?? '');

  const buildNextRule = (): RateLimitRule => {
    const trimmedMessage = message.trim();
    const budget: GlobalHourlyBudget | null = budgetEnabled
      ? {
          enabled: true,
          softLimit,
          degradedPerIpLimit,
          hardLimit: hardLimitEnabled ? hardLimit : null,
        }
      : initialBudget !== null
        ? {
            enabled: false,
            softLimit,
            degradedPerIpLimit,
            hardLimit: hardLimitEnabled ? hardLimit : null,
          }
        : null;

    return {
      enabled,
      perIp: {
        windowSeconds,
        maxRequests,
        blockSeconds,
      },
      globalHourlyBudget: budget,
      ...(trimmedMessage.length > 0 ? { message: trimmedMessage } : {}),
    };
  };

  const draftRule = buildNextRule();
  const validation = validateRateLimitRuleDraft(draftRule);
  const unchanged = areRateLimitRulesEqual(initialRule, draftRule);
  const domainMeta = describeDomain(entry.domain);

  const baselineReferenceRule =
    entry.ruleKey === GLOBAL_DEFAULT_RULE_KEY || entry.hasExplicitDefault
      ? entry.defaultRule
      : fallbackGlobalRule;
  const previewRetryAfter = blockSeconds > 0 ? blockSeconds : windowSeconds;
  const previewMessage = message.trim().length > 0 ? message.trim() : DEFAULT_RATE_LIMIT_MESSAGE;

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!validation.valid || unchanged || isSubmitting) {
          return;
        }
        onApplyRule(entry, draftRule);
        onClose();
      }}
    >
      <Drawer.Header
        className="
          flex flex-row items-start justify-between gap-3 border-b border-separator/80 px-5 py-4
        "
      >
        <div className="flex min-w-0 items-start gap-2.5">
          <IconBadge icon={<SlidersHorizontal strokeWidth={1.75} />} size="sm" tone="accent" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <Drawer.Heading className="text-sm font-semibold">{entry.label}</Drawer.Heading>
              <StatusBadge tone={domainMeta.tone}>{domainMeta.label}</StatusBadge>
            </div>
            <p className="mt-0.5 font-mono text-2xs text-muted">{entry.ruleKey}</p>
            {entry.routes.length > 0 ? (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {entry.routes.map((route) => (
                  <span
                    key={`${route.method}:${route.path}`}
                    className="
                      inline-flex items-center gap-1 rounded-md border border-border/70
                      bg-surface-secondary/70 px-1.5 py-0.5 font-mono text-2xs text-foreground
                    "
                  >
                    <span className="font-semibold text-accent">{route.method}</span>
                    <span>{route.path}</span>
                  </span>
                ))}
              </div>
            ) : (
              <p className="mt-1 text-2xs text-muted">
                作用于全站所有未声明独立默认规则与覆写的受管接口
              </p>
            )}
          </div>
        </div>
        <Drawer.CloseTrigger className="static shrink-0" />
      </Drawer.Header>

      <Drawer.Body className="m-0 studio-scrollbar-auto flex-1 px-5 py-4">
        <div className="flex flex-col gap-5">
          <section
            className="
              flex items-center justify-between gap-3 rounded-xl border border-border/75
              bg-surface-secondary/45 px-3.5 py-2.5 text-xs
            "
          >
            <div className="min-w-0 space-y-0.5">
              <p className="font-medium text-foreground">
                {entry.hasExplicitDefault ? '契约默认规则' : '当前继承的全站兜底'}
              </p>
              <p className="text-muted tabular-nums">
                {formatPerIpSummary(baselineReferenceRule, entry.unit)}
                {baselineReferenceRule.globalHourlyBudget?.enabled
                  ? ` · ${formatBudgetSummary(baselineReferenceRule, entry.unit)}`
                  : ''}
              </p>
            </div>
            {hasOverride || effectiveSource === 'override' ? (
              <Button
                isDisabled={isSubmitting}
                size="sm"
                type="button"
                variant="ghost"
                onPress={() => {
                  onRestoreDefault(entry);
                  onClose();
                }}
              >
                <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                恢复默认
              </Button>
            ) : null}
          </section>

          {validation.formError !== null ? (
            <FormAlertBanner message={validation.formError} />
          ) : null}

          <section className="space-y-3.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold text-foreground">单 IP 频率与冷却控制</h3>
                <p className="text-2xs text-muted">
                  固定时间窗计数；设置冷却时长可防止在窗口边界连续踩点连刷
                </p>
              </div>
              <Switch
                aria-label="启用单 IP 限流"
                isDisabled={isSubmitting}
                isSelected={enabled}
                size="sm"
                onChange={setEnabled}
              >
                <Switch.Content>
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                  <span className="text-xs font-medium text-foreground">
                    {enabled ? '已开启' : '已关闭'}
                  </span>
                </Switch.Content>
              </Switch>
            </div>

            <div
              className={cn(
                `
                  grid grid-cols-1 gap-3.5 transition-opacity
                  sm:grid-cols-3
                `,
                !enabled && 'opacity-60',
              )}
            >
              <RuleNumberInput
                errorText={validation.fieldErrors.windowSeconds ?? null}
                helperTag={`${RATE_LIMIT_RULE_BOUNDS.windowSeconds.min}–${RATE_LIMIT_RULE_BOUNDS.windowSeconds.max} 秒`}
                isDisabled={isSubmitting || !enabled}
                label="统计时间窗 (秒)"
                maxValue={RATE_LIMIT_RULE_BOUNDS.windowSeconds.max}
                minValue={RATE_LIMIT_RULE_BOUNDS.windowSeconds.min}
                name="windowSeconds"
                step={10}
                value={windowSeconds}
                onChange={setWindowSeconds}
              />
              <RuleNumberInput
                errorText={validation.fieldErrors.maxRequests ?? null}
                helperTag={`${RATE_LIMIT_RULE_BOUNDS.maxRequests.min}–${RATE_LIMIT_RULE_BOUNDS.maxRequests.max} ${entry.unit}`}
                isDisabled={isSubmitting || !enabled}
                label={`窗口上限 (${entry.unit})`}
                maxValue={RATE_LIMIT_RULE_BOUNDS.maxRequests.max}
                minValue={RATE_LIMIT_RULE_BOUNDS.maxRequests.min}
                name="maxRequests"
                step={1}
                value={maxRequests}
                onChange={setMaxRequests}
              />
              <RuleNumberInput
                errorText={validation.fieldErrors.blockSeconds ?? null}
                helperTag="0 = 仅拦截至窗末"
                isDisabled={isSubmitting || !enabled}
                label="超限冷却 (秒)"
                maxValue={RATE_LIMIT_RULE_BOUNDS.blockSeconds.max}
                minValue={RATE_LIMIT_RULE_BOUNDS.blockSeconds.min}
                name="blockSeconds"
                step={10}
                value={blockSeconds}
                onChange={setBlockSeconds}
              />
            </div>

            <p
              className="
                rounded-lg bg-surface-secondary/55 px-3 py-2 text-2xs text-muted tabular-nums
              "
            >
              语义预览：
              {enabled
                ? `同一 IP 每 ${windowSeconds} 秒最多请求 ${maxRequests} ${entry.unit}${
                    blockSeconds > 0
                      ? `，超限后独立冷却 ${blockSeconds} 秒`
                      : '，超限后等待当前窗口结束恢复'
                  }。`
                : '单 IP 限流已关闭（若开启全站小时预算且触发软降级，仍会自动接管单 IP 上限）。'}
            </p>
          </section>

          <Separator />

          <section className="space-y-3.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold text-foreground">全站小时预算保护（可选）</h3>
                <p className="text-2xs text-muted">
                  按自然小时累计全站放行量，超软红线自动压低单 IP 上限，超硬顶触发全站熔断
                </p>
              </div>
              <Switch
                aria-label="启用全站小时预算保护"
                isDisabled={isSubmitting}
                isSelected={budgetEnabled}
                size="sm"
                onChange={setBudgetEnabled}
              >
                <Switch.Content>
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                  <span className="text-xs font-medium text-foreground">
                    {budgetEnabled ? '已启用' : '未启用'}
                  </span>
                </Switch.Content>
              </Switch>
            </div>

            {budgetEnabled ? (
              <div className="space-y-3.5">
                <div
                  className="
                    grid grid-cols-1 gap-3.5
                    sm:grid-cols-2
                  "
                >
                  <RuleNumberInput
                    errorText={validation.fieldErrors.softLimit ?? null}
                    helperTag={`${RATE_LIMIT_RULE_BOUNDS.budgetSoftLimit.min}–${RATE_LIMIT_RULE_BOUNDS.budgetSoftLimit.max} ${entry.unit}/h`}
                    isDisabled={isSubmitting}
                    label={`小时软降级红线 (${entry.unit}/h)`}
                    maxValue={RATE_LIMIT_RULE_BOUNDS.budgetSoftLimit.max}
                    minValue={RATE_LIMIT_RULE_BOUNDS.budgetSoftLimit.min}
                    name="softLimit"
                    step={100}
                    value={softLimit}
                    onChange={setSoftLimit}
                  />
                  <RuleNumberInput
                    errorText={validation.fieldErrors.degradedPerIpLimit ?? null}
                    helperTag={`须 <= 正常单 IP 上限 (${maxRequests})`}
                    isDisabled={isSubmitting}
                    label={`降级单 IP 上限 (${entry.unit})`}
                    maxValue={RATE_LIMIT_RULE_BOUNDS.budgetDegradedPerIpLimit.max}
                    minValue={RATE_LIMIT_RULE_BOUNDS.budgetDegradedPerIpLimit.min}
                    name="degradedPerIpLimit"
                    step={1}
                    value={degradedPerIpLimit}
                    onChange={setDegradedPerIpLimit}
                  />
                </div>

                <div
                  className="
                    space-y-2.5 rounded-xl border border-border/75 bg-surface-secondary/40 p-3
                  "
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-foreground">
                      开启小时硬熔断顶（达标后全站排队至整点）
                    </span>
                    <Switch
                      aria-label="开启小时硬熔断顶"
                      isDisabled={isSubmitting}
                      isSelected={hardLimitEnabled}
                      size="sm"
                      onChange={setHardLimitEnabled}
                    >
                      <Switch.Content>
                        <Switch.Control>
                          <Switch.Thumb />
                        </Switch.Control>
                      </Switch.Content>
                    </Switch>
                  </div>
                  {hardLimitEnabled ? (
                    <RuleNumberInput
                      errorText={validation.fieldErrors.hardLimit ?? null}
                      helperTag={`须 >= 软红线 (${softLimit.toLocaleString('zh-CN')})`}
                      isDisabled={isSubmitting}
                      label={`小时硬熔断顶 (${entry.unit}/h)`}
                      maxValue={RATE_LIMIT_RULE_BOUNDS.budgetHardLimit.max}
                      minValue={RATE_LIMIT_RULE_BOUNDS.budgetHardLimit.min}
                      name="hardLimit"
                      step={100}
                      value={hardLimit}
                      onChange={setHardLimit}
                    />
                  ) : (
                    <p className="text-2xs text-muted">仅执行软降级保护，不触发全站硬熔断。</p>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 text-center text-2xs tabular-nums">
                  <div className="rounded-lg border border-success/30 bg-success-soft/35 p-2">
                    <p className="font-semibold text-success">正常阶段</p>
                    <p className="mt-0.5 text-muted">&lt; {softLimit.toLocaleString('zh-CN')}/h</p>
                    <p className="mt-0.5 font-medium text-foreground">
                      {maxRequests} {entry.unit}/IP
                    </p>
                  </div>
                  <div className="rounded-lg border border-warning/30 bg-warning-soft/35 p-2">
                    <p className="font-semibold text-warning">软降级</p>
                    <p className="mt-0.5 text-muted">≥ {softLimit.toLocaleString('zh-CN')}/h</p>
                    <p className="mt-0.5 font-medium text-foreground">
                      收紧至 {degradedPerIpLimit} {entry.unit}/IP
                    </p>
                  </div>
                  <div className="rounded-lg border border-danger/30 bg-danger-soft/35 p-2">
                    <p className="font-semibold text-danger">硬熔断</p>
                    <p className="mt-0.5 text-muted">
                      {hardLimitEnabled ? `≥ ${hardLimit.toLocaleString('zh-CN')}/h` : '已关闭'}
                    </p>
                    <p className="mt-0.5 font-medium text-foreground">
                      {hardLimitEnabled ? '全站排队 429' : '仅保持软降级'}
                    </p>
                  </div>
                </div>
              </div>
            ) : null}
          </section>

          <Separator />

          <section className="space-y-3">
            <TextField
              fullWidth
              isDisabled={isSubmitting}
              isInvalid={validation.fieldErrors.message !== undefined}
              name="rate-limit-custom-message"
              value={message}
              onChange={setMessage}
            >
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs">自定义 429 友好提示（选填）</Label>
                <span className="text-2xs text-muted tabular-nums">
                  {message.length} / {RATE_LIMIT_RULE_BOUNDS.messageMaxLength}
                </span>
              </div>
              <Input
                maxLength={RATE_LIMIT_RULE_BOUNDS.messageMaxLength}
                placeholder={`留空默认：${DEFAULT_RATE_LIMIT_MESSAGE}`}
                variant="secondary"
              />
              {validation.fieldErrors.message !== undefined ? (
                <FieldError>{validation.fieldErrors.message}</FieldError>
              ) : null}
            </TextField>

            <div className="rounded-xl border border-border/75 bg-surface-secondary/50 p-3">
              <div className="flex items-center justify-between gap-2 text-2xs text-muted">
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <Shield aria-hidden="true" className="size-3.5 text-accent" strokeWidth={1.75} />
                  429 线协议预览
                </span>
                <span className="font-mono">Retry-After: {previewRetryAfter}</span>
              </div>
              <pre className="mt-2 overflow-x-auto font-mono text-2xs/relaxed text-muted">
                {JSON.stringify(
                  {
                    defined: true,
                    code: 'TOO_MANY_REQUESTS',
                    message: previewMessage,
                    data: {
                      retryAfterSeconds: previewRetryAfter,
                      scope: 'ip',
                      ruleKey: entry.ruleKey,
                    },
                  },
                  null,
                  2,
                )}
              </pre>
            </div>
          </section>
        </div>
      </Drawer.Body>

      <Drawer.Footer className="flex items-center justify-end gap-2 border-t border-separator/80 px-5 py-3.5">
        <Button
          isDisabled={isSubmitting}
          size="sm"
          type="button"
          variant="tertiary"
          onPress={onClose}
        >
          取消
        </Button>
        <Button
          isDisabled={!validation.valid || unchanged || isSubmitting}
          size="sm"
          type="submit"
          variant="primary"
        >
          应用到草稿
        </Button>
      </Drawer.Footer>
    </form>
  );
};

export const RateLimitRuleDrawer = ({
  isOpen,
  entry,
  effectiveRule,
  effectiveSource,
  hasOverride,
  fallbackGlobalRule,
  isSubmitting,
  onOpenChange,
  onApplyRule,
  onRestoreDefault,
}: RateLimitRuleDrawerProps) => {
  const openSession = useDialogOpenSession(isOpen);

  return (
    <Drawer.Backdrop
      isDismissable={!isSubmitting}
      isKeyboardDismissDisabled={isSubmitting}
      isOpen={isOpen}
      variant="blur"
      onOpenChange={(nextOpen) => {
        if (isSubmitting && !nextOpen) {
          return;
        }
        onOpenChange(nextOpen);
      }}
    >
      <Drawer.Content placement="right">
        <Drawer.Dialog
          className="flex h-full w-130 max-w-[94vw] flex-col bg-surface p-0"
          data-testid="rate-limit-rule-drawer"
        >
          {entry !== null && effectiveRule !== null ? (
            <RuleDrawerBody
              key={`${openSession}:${entry.ruleKey}`}
              effectiveSource={effectiveSource}
              entry={entry}
              fallbackGlobalRule={fallbackGlobalRule}
              hasOverride={hasOverride}
              initialRule={effectiveRule}
              isSubmitting={isSubmitting}
              onApplyRule={onApplyRule}
              onClose={() => onOpenChange(false)}
              onRestoreDefault={onRestoreDefault}
            />
          ) : null}
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
};
