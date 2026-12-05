import { Button, Card, toast } from '@heroui/react';
import {
  Bell,
  BellRing,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  Eye,
  Info,
  Palette,
  Plus,
  ShieldAlert,
  Sparkles,
  SwatchBook,
  TriangleAlert,
} from 'lucide-react';
import { useState } from 'react';

import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { IconBadge } from '@/components/IconBadge';
import { StatusBadge } from '@/components/StatusBadge';
import { confirm } from '@/stores/confirm.store';

import { MOCK_TOKEN_SWATCHES } from './mock-data';

export interface PlaygroundFeedbackStatesSectionProps {
  readonly onOpenLightbox: () => void;
}

export const PlaygroundFeedbackStatesSection = ({
  onOpenLightbox,
}: PlaygroundFeedbackStatesSectionProps) => {
  const [confirmSummary, setConfirmSummary] = useState('尚未触发');
  const [retryCount, setRetryCount] = useState(0);

  const handleStandardConfirm = async () => {
    const agreed = await confirm({
      title: '采纳这组读者分类标签？',
      description: '采纳后将立即更新作品的正式标签展示，可随时在资料页调整。',
      confirmLabel: '确认采纳',
      tone: 'accent',
    });
    setConfirmSummary(agreed ? '常规确认：已确认' : '常规确认：已取消');
  };

  const handleDangerConfirm = async () => {
    const agreed = await confirm({
      title: '下架最后一话已发布章节？',
      description:
        '继续操作将同步把《白夜回声》转为草稿（从主站下架）。\n此模式禁用误点遮罩与 ESC 关闭，须显式点击按钮。',
      confirmLabel: '确认下架并转草稿',
      tone: 'danger',
    });
    setConfirmSummary(agreed ? '危险确认：已显式确认' : '危险确认：已取消');
  };

  return (
    <section className="flex scroll-mt-20 flex-col gap-4" id="section-tokens">
      <div className="flex items-center gap-2.5">
        <IconBadge icon={<Palette strokeWidth={1.75} />} size="sm" tone="accent" />
        <h2 className="text-lg font-semibold text-foreground">设计系统与反馈态</h2>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card className="border border-border/80 bg-surface">
          <Card.Header className="flex flex-row items-center gap-2.5">
            <IconBadge icon={<SwatchBook strokeWidth={1.75} />} size="sm" tone="neutral" />
            <Card.Title>暖调 oklch 色板</Card.Title>
          </Card.Header>
          <Card.Content className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {MOCK_TOKEN_SWATCHES.map((swatch) => (
                <div
                  key={swatch.name}
                  className="overflow-hidden rounded-xl border border-border/80 bg-surface"
                >
                  <div
                    className={`flex min-h-12 items-end px-2.5 pt-2 pb-1.5 font-mono text-[11px] ${
                      swatch.darkText === true ? 'text-foreground' : 'text-white'
                    }`}
                    style={{ backgroundColor: swatch.cssVar }}
                  >
                    <span className="truncate">{swatch.name}</span>
                  </div>
                  <p className="px-2.5 py-1.5 text-xs text-muted">{swatch.label}</p>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/70 bg-background/70 p-3">
              <StatusBadge dot tone="neutral">
                草稿
              </StatusBadge>
              <StatusBadge dot tone="accent">
                连载中
              </StatusBadge>
              <StatusBadge dot tone="success">
                已上架
              </StatusBadge>
              <StatusBadge dot tone="warning">
                待发布
              </StatusBadge>
              <StatusBadge dot tone="danger">
                上传异常
              </StatusBadge>
              <StatusBadge
                icon={<Sparkles aria-hidden="true" className="size-3" strokeWidth={1.75} />}
                tone="accent"
                variant="primary"
              >
                编辑精选
              </StatusBadge>
            </div>
          </Card.Content>
        </Card>

        <Card className="border border-border/80 bg-surface">
          <Card.Header className="flex flex-row items-center gap-2.5">
            <IconBadge icon={<BellRing strokeWidth={1.75} />} size="sm" tone="neutral" />
            <Card.Title>Toast、确认弹窗与灯箱</Card.Title>
          </Card.Header>
          <Card.Content className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <p className="text-xs font-medium text-muted">Toast 五语义形态</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onPress={() => toast('已保存草稿改动')}>
                  <Bell aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  Default
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() =>
                    toast.info('后台上传仍在继续', {
                      description: '收起抽屉后可在顶栏胶囊查看实时进度。',
                    })
                  }
                >
                  <Info aria-hidden="true" className="size-3.5 text-accent" strokeWidth={1.75} />
                  Info
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() =>
                    toast.success('第 12 话已发布上线', {
                      description: '主站读者现在可以阅读最新章节。',
                    })
                  }
                >
                  <CircleCheck
                    aria-hidden="true"
                    className="size-3.5 text-success"
                    strokeWidth={1.75}
                  />
                  Success
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() =>
                    toast.warning('作品尚无已发布章节', {
                      description: '请先发布至少 1 话再点亮上架。',
                    })
                  }
                >
                  <TriangleAlert
                    aria-hidden="true"
                    className="size-3.5 text-warning"
                    strokeWidth={1.75}
                  />
                  Warning
                </Button>
                <Button
                  size="sm"
                  variant="danger-soft"
                  onPress={() =>
                    toast.danger('有 1 张图片转码失败', {
                      description: '请在上传中心点击该话重试。',
                    })
                  }
                >
                  <CircleAlert aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  Danger
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <p className="text-xs font-medium text-muted">
                指令式 confirm() · <span className="text-foreground">{confirmSummary}</span>
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onPress={() => void handleStandardConfirm()}>
                  <CircleHelp aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  常规确认
                </Button>
                <Button size="sm" variant="danger" onPress={() => void handleDangerConfirm()}>
                  <ShieldAlert aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  危险联动确认（禁误关）
                </Button>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <p className="text-xs font-medium text-muted">全屏核验灯箱</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="primary" onPress={onOpenLightbox}>
                  <Eye aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  打开 6 页漫画灯箱
                </Button>
                <span className="text-xs text-muted">← / → · + / - · 0 · R · ESC</span>
              </div>
            </div>
          </Card.Content>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <Card className="border border-border/80 bg-surface">
          <EmptyState
            action={
              <Button size="sm" variant="primary" onPress={() => toast.info('即将前往新书入库')}>
                <Plus aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                入库第一部作品
              </Button>
            }
            description="书架还空着呢，入库一部喜欢的百合漫画或小说吧。"
            title="当前筛选下还没有作品"
          />
        </Card>
        <Card className="border border-border/80 bg-surface">
          <ErrorState
            error={new Error('服务暂时繁忙，未能读取最新书库列表')}
            retryLabel={retryCount > 0 ? `重新加载（已重试 ${retryCount} 次）` : '重新加载'}
            title="暂时无法加载内容"
            onRetry={() => {
              setRetryCount((count) => count + 1);
              toast.info('已重新发起加载');
            }}
          />
        </Card>
      </div>
    </section>
  );
};
