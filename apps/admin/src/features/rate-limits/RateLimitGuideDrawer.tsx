import { Button, Drawer } from '@heroui/react';
import { BookOpen, Database, Gauge, Layers, ShieldCheck } from 'lucide-react';

import { IconBadge } from '@/components/IconBadge';
import { StatusBadge } from '@/components/StatusBadge';
import { GLOBAL_DEFAULT_RULE_KEY, resolveEffectiveRateLimitRule } from '@moelian/contracts/common';
import type { DynamicRateLimitConfig, RateLimitCatalogEntry } from '@moelian/contracts/common';

import { formatBudgetSummary, formatPerIpSummary } from './rate-limit-form';

export interface RateLimitGuideDrawerProps {
  isOpen: boolean;
  config: DynamicRateLimitConfig;
  catalog: ReadonlyArray<RateLimitCatalogEntry>;
  catalogByKey: ReadonlyMap<string, RateLimitCatalogEntry>;
  isDraftDirty: boolean;
  onOpenChange: (open: boolean) => void;
}

export const RateLimitGuideDrawer = ({
  isOpen,
  config,
  catalog,
  catalogByKey,
  isDraftDirty,
  onOpenChange,
}: RateLimitGuideDrawerProps) => {
  const globalEffective = resolveEffectiveRateLimitRule(
    GLOBAL_DEFAULT_RULE_KEY,
    config,
    catalogByKey,
  );
  const budgetedEntries = catalog
    .map((entry) => ({
      entry,
      resolved: resolveEffectiveRateLimitRule(entry.ruleKey, config, catalogByKey),
    }))
    .filter(({ resolved }) => Boolean(resolved.rule.globalHourlyBudget?.enabled));

  return (
    <Drawer.Backdrop isDismissable isOpen={isOpen} variant="blur" onOpenChange={onOpenChange}>
      <Drawer.Content placement="right">
        <Drawer.Dialog
          className="flex h-full w-110 max-w-[92vw] flex-col bg-surface p-0"
          data-testid="rate-limit-guide-drawer"
        >
          <Drawer.Header
            className="
              flex flex-row items-center justify-between gap-3 border-b border-separator/80 px-5
              py-4
            "
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <IconBadge icon={<BookOpen strokeWidth={1.75} />} size="sm" tone="accent" />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Drawer.Heading className="text-sm font-semibold">
                    分层防护与策略引擎说明
                  </Drawer.Heading>
                  <StatusBadge tone={isDraftDirty ? 'warning' : 'neutral'}>
                    {isDraftDirty ? '草稿参数联动' : '线上参数联动'}
                  </StatusBadge>
                </div>
                <p className="mt-0.5 text-xs text-muted">
                  契约自动发现、单一限流守卫与可选全站小时预算保护机制
                </p>
              </div>
            </div>
            <Drawer.CloseTrigger className="static" />
          </Drawer.Header>

          <Drawer.Body className="m-0 studio-scrollbar-auto flex-1 px-5 py-4">
            <div className="flex flex-col gap-4 text-xs/relaxed text-muted">
              <section
                className="
                  space-y-2 rounded-xl border border-border/75 bg-surface-secondary/45 p-3.5
                "
              >
                <div className="flex items-center gap-2 font-semibold text-foreground">
                  <ShieldCheck
                    aria-hidden="true"
                    className="size-4 text-accent"
                    strokeWidth={1.75}
                  />
                  <span>1. 契约单一真源与全站动态限流</span>
                </div>
                <p>
                  策略目录由 <code className="font-mono">@moelian/contracts</code> 的 OpenAPI 与{' '}
                  <code className="font-mono">rateLimit</code>{' '}
                  元数据在启动期自动采集，后台仅存储增量覆写表（发布后 5 秒内同步全节点）：
                </p>
                <ul className="list-disc space-y-1 pl-4 tabular-nums">
                  <li>
                    全站默认兜底（<code className="font-mono">global.default</code>）：
                    {formatPerIpSummary(globalEffective.rule, '次')}
                  </li>
                  <li>
                    生效规则优先级：线上覆写 &gt; 契约显式默认 &gt;
                    全站默认兜底（单请求仅计数一次主策略）。
                  </li>
                  <li>
                    已开启小时预算保护的策略（{budgetedEntries.length} 项）：
                    {budgetedEntries.length > 0
                      ? budgetedEntries
                          .map(
                            ({ entry, resolved }) =>
                              `${entry.label}（${formatBudgetSummary(resolved.rule, entry.unit)}）`,
                          )
                          .join('；')
                      : '当前无开启项'}
                  </li>
                </ul>
              </section>

              <section
                className="
                  space-y-2 rounded-xl border border-border/75 bg-surface-secondary/45 p-3.5
                "
              >
                <div className="flex items-center gap-2 font-semibold text-foreground">
                  <Layers aria-hidden="true" className="size-4 text-warning" strokeWidth={1.75} />
                  <span>2. 边缘网关与业务配额边界</span>
                </div>
                <p>本页管理 HTTP 入口高频防刷，外层基座与长期业务配额各司其职：</p>
                <ul className="list-disc space-y-1 pl-4">
                  <li>边缘层：EdgeOne 图床限速 + OpenResty 源站兜底拦截突发并发洪峰。</li>
                  <li>
                    业务配额层：邮箱验证码每日 400
                    封自然日硬限额、登录失败退避仍在对应领域服务内部执行。
                  </li>
                  <li>
                    管理后台 <code className="font-mono">/admin/*</code>{' '}
                    端点已自动豁免，不会误锁管理员。
                  </li>
                </ul>
              </section>

              <section
                className="
                  space-y-2 rounded-xl border border-border/75 bg-surface-secondary/45 p-3.5
                "
              >
                <div className="flex items-center gap-2 font-semibold text-foreground">
                  <Database aria-hidden="true" className="size-4 text-success" strokeWidth={1.75} />
                  <span>3. 章节 COS 元数据内置缓存</span>
                </div>
                <p>
                  漫画页序清单与小说正文索引在后端自动启用 30 分钟 Redis
                  缓存（按不可变资源键隔离），每次请求仍动态签发最新图片防盗链，无需人工配置。
                </p>
              </section>

              <section
                className="
                  space-y-2 rounded-xl border border-border/75 bg-surface-secondary/45 p-3.5
                "
              >
                <div className="flex items-center gap-2 font-semibold text-foreground">
                  <Gauge aria-hidden="true" className="size-4 text-accent" strokeWidth={1.75} />
                  <span>4. 按策略键分桶的 Redis 遥测口径</span>
                </div>
                <p>
                  任意策略触发 429 均实时记录拦截量、24h HyperLogLog 独立 IP 与 48h Top
                  来源；启用小时预算、重点防护或已覆写的策略额外记录放行水位与高活跃 IP
                  榜，零新增数据库表。
                </p>
              </section>
            </div>
          </Drawer.Body>

          <Drawer.Footer className="border-t border-separator/80 px-5 py-3.5">
            <Button size="sm" type="button" variant="secondary" onPress={() => onOpenChange(false)}>
              关闭说明
            </Button>
          </Drawer.Footer>
        </Drawer.Dialog>
      </Drawer.Content>
    </Drawer.Backdrop>
  );
};
