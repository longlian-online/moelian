import { buttonVariants, Card } from '@heroui/react';
import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, Link, Outlet, useRouter } from '@tanstack/react-router';
import type { ErrorComponentProps } from '@tanstack/react-router';
import { Compass } from 'lucide-react';

import { BrandMark } from '@/components/BrandMark';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';

export interface RouterContext {
  queryClient: QueryClient;
}

const RootLayout = () => (
  <div className="min-h-dvh bg-background text-foreground" data-studio-auth-root="">
    <Outlet />
  </div>
);

const RootErrorComponent = ({ error, reset }: ErrorComponentProps) => {
  const router = useRouter();

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background p-6">
      <BrandMark size="md" />
      <ErrorState
        error={error}
        retryLabel="重新加载"
        title="页面发生异常"
        onRetry={() => {
          reset();
          void router.invalidate();
        }}
      />
    </main>
  );
};

export const RootNotFound = () => (
  <main className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-background px-6 py-12">
    <Link
      aria-label="moelian studio，返回首页"
      className="
        inline-flex studio-press items-center rounded-xl px-2 py-1 transition-colors
        hover:bg-surface-secondary
        focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus
      "
      search={{}}
      to="/"
    >
      <BrandMark size="md" />
    </Link>
    <Card className="w-full max-w-md border border-border/80 bg-surface shadow-xs">
      <Card.Content>
        <EmptyState
          action={
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <Link className={buttonVariants({ size: 'sm', variant: 'primary' })} to="/">
                返回概览
              </Link>
              <Link className={buttonVariants({ size: 'sm', variant: 'secondary' })} to="/works">
                前往书库
              </Link>
            </div>
          }
          description="当前访问的地址不存在或已下线，请返回今日书房或前往藏书室继续工作。"
          icon={<Compass aria-hidden="true" className="size-6" strokeWidth={1.5} />}
          title="页面不存在或已被移除"
        />
      </Card.Content>
    </Card>
  </main>
);

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  errorComponent: RootErrorComponent,
  notFoundComponent: RootNotFound,
});
