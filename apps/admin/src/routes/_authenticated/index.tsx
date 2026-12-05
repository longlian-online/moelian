import { Card } from '@heroui/react';
import { createFileRoute } from '@tanstack/react-router';
import { Sparkles } from 'lucide-react';

import { IconBadge } from '@/components/IconBadge';
import { StatusBadge } from '@/components/StatusBadge';
import { useAuthStore } from '@/features/auth/auth.store';

const StudioHomePlaceholder = () => {
  const admin = useAuthStore((state) => state.admin);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8">
      <Card className="border border-border/80 bg-surface p-0 shadow-xs">
        <Card.Header className="flex flex-row items-center justify-between gap-4 px-6 pt-6 pb-3">
          <div className="flex min-w-0 items-center gap-3">
            <IconBadge icon={<Sparkles strokeWidth={1.75} />} size="md" tone="accent" />
            <div className="min-w-0">
              <Card.Title className="truncate text-lg font-semibold text-foreground">
                {admin !== null ? `你好，${admin.nickname}` : '欢迎回到工作室'}
              </Card.Title>
              {admin !== null ? (
                <Card.Description className="truncate text-xs text-muted">
                  @{admin.username}
                </Card.Description>
              ) : null}
            </div>
          </div>
          <StatusBadge tone="success">会话已就绪</StatusBadge>
        </Card.Header>

        <Card.Content className="px-6 pt-1 pb-6">
          <p className="text-sm leading-relaxed text-muted">
            认证会话与工作台壳层已上线，后续切片将陆续接入标签、读者来信、站务成员、藏书室、全局上传中心与今日书房概览。
          </p>
        </Card.Content>
      </Card>
    </div>
  );
};

export const Route = createFileRoute('/_authenticated/')({
  component: StudioHomePlaceholder,
});
