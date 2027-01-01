import { Button, Drawer } from '@heroui/react';
import { BookOpen, Database, Gauge, Layers, ShieldCheck } from 'lucide-react';

import { IconBadge } from '@/components/IconBadge';
import { StatusBadge } from '@/components/StatusBadge';
import type { PublicRateLimitConfig } from '@moelian/contracts/common';

export interface RateLimitGuideDrawerProps {
  isOpen: boolean;
  config: PublicRateLimitConfig;
  isDraftDirty: boolean;
  onOpenChange: (open: boolean) => void;
}

export const RateLimitGuideDrawer = ({
  isOpen,
  config,
  isDraftDirty,
  onOpenChange,
}: RateLimitGuideDrawerProps) => (
  <Drawer.Backdrop isDismissable isOpen={isOpen} variant="blur" onOpenChange={onOpenChange}>
    <Drawer.Content placement="right">
      <Drawer.Dialog
        className="flex h-full w-110 max-w-[92vw] flex-col bg-surface p-0"
        data-testid="rate-limit-guide-drawer"
      >
        <Drawer.Header
          className="
            flex flex-row items-center justify-between gap-3 border-b border-separator/80 px-5 py-4
          "
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <IconBadge icon={<BookOpen strokeWidth={1.75} />} size="sm" tone="accent" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Drawer.Heading className="text-sm font-semibold">
                  分层防护与口径说明
                </Drawer.Heading>
                <StatusBadge tone={isDraftDirty ? 'warning' : 'neutral'}>
                  {isDraftDirty ? '草稿参数联动' : '线上参数联动'}
                </StatusBadge>
              </div>
              <p className="mt-0.5 text-xs text-muted">
                从边缘 CDN 到业务接口的完整防刷与成本保护链路
              </p>
            </div>
          </div>
          <Drawer.CloseTrigger className="static" />
        </Drawer.Header>

        <Drawer.Body className="m-0 studio-scrollbar-auto flex-1 px-5 py-4">
          <div className="flex flex-col gap-4 text-xs/relaxed text-muted">
            <section className="space-y-2 rounded-xl border border-border/75 bg-surface-secondary/45 p-3.5">
              <div className="flex items-center gap-2 font-semibold text-foreground">
                <ShieldCheck aria-hidden="true" className="size-4 text-accent" strokeWidth={1.75} />
                <span>1. 业务层动态限流（本页实时生效）</span>
              </div>
              <p>针对公开章节接口与作品详情接口执行动态限流，修改并发布后 5 秒内同步全节点：</p>
              <ul className="list-disc space-y-1 pl-4 tabular-nums">
                <li>
                  章节内容单 IP：
                  {config.chapterPerIp.enabled
                    ? `每 ${config.chapterPerIp.windowSeconds} 秒最多 ${config.chapterPerIp.maxRequests} 话，超限独立冷却 ${config.chapterPerIp.blockSeconds} 秒（防止窗口边界连续踩点连刷）`
                    : '当前草稿已关闭'}
                </li>
                <li>
                  全站小时预算阀：
                  {config.chapterGlobalBudget.enabled
                    ? `全站每小时达 ${config.chapterGlobalBudget.hourlySoftLimit.toLocaleString('zh-CN')} 话自动软降级为单 IP ${config.chapterGlobalBudget.degradedPerIpLimit} 话/窗；` +
                      (config.chapterGlobalBudget.hourlyHardLimit !== null
                        ? `达 ${config.chapterGlobalBudget.hourlyHardLimit.toLocaleString('zh-CN')} 话触发全站硬熔断兜底`
                        : '当前不开启硬熔断')
                    : '当前草稿已关闭'}
                </li>
                <li>
                  作品详情单 IP：
                  {config.workDetailPerIp.enabled
                    ? `每 ${config.workDetailPerIp.windowSeconds} 秒最多 ${config.workDetailPerIp.maxRequests} 次`
                    : '当前草稿已关闭'}
                </li>
              </ul>
            </section>

            <section className="space-y-2 rounded-xl border border-border/75 bg-surface-secondary/45 p-3.5">
              <div className="flex items-center gap-2 font-semibold text-foreground">
                <Layers aria-hidden="true" className="size-4 text-warning" strokeWidth={1.75} />
                <span>2. 边缘网关与源站兜底（运维层固定基座）</span>
              </div>
              <p>
                本页仅负责业务层平滑限流与友好 429
                倒计时页面，外层仍有两道运维基座防止极端并发洪峰：
              </p>
              <ul className="list-disc space-y-1 pl-4">
                <li>EdgeOne 图床精准速率限制：拦截单 IP 高频并发抽干冷门章节图片回源流量。</li>
                <li>
                  OpenResty 源站兜底限流：拦截绕过正常浏览节奏的突发高频请求并已修复 XFF 信任链。
                </li>
              </ul>
            </section>

            <section className="space-y-2 rounded-xl border border-border/75 bg-surface-secondary/45 p-3.5">
              <div className="flex items-center gap-2 font-semibold text-foreground">
                <Database aria-hidden="true" className="size-4 text-success" strokeWidth={1.75} />
                <span>3. 章节 COS 元数据内置缓存</span>
              </div>
              <p>
                漫画页序清单与小说正文索引在后端自动启用 30 分钟 Redis
                缓存（按不可变资源键隔离），每次请求仍动态签发最新图片防盗链，无需人工配置。
              </p>
            </section>

            <section className="space-y-2 rounded-xl border border-border/75 bg-surface-secondary/45 p-3.5">
              <div className="flex items-center gap-2 font-semibold text-foreground">
                <Gauge aria-hidden="true" className="size-4 text-accent" strokeWidth={1.75} />
                <span>4. 参考数据采集口径</span>
              </div>
              <p>
                本页所有水位、7 日基线、拦截率与 Top IP 均由后端限流守卫实时写入 Redis（7
                天滚动小时桶 + 48 小时 Top ZSet +
                HyperLogLog），零新增数据库表。新上线初期随运行时间持续补齐 168 小时样本。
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
