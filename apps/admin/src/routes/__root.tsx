import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, Link, Outlet, useRouter } from '@tanstack/react-router';
import type { ErrorComponentProps } from '@tanstack/react-router';
import { Compass } from 'lucide-react';

import { ErrorState } from '@/components/ErrorState';
import { IconBadge } from '@/components/IconBadge';

export interface RouterContext {
  readonly queryClient: QueryClient;
}

const RootLayout = () => (
  <div className="min-h-dvh bg-background text-foreground">
    <Outlet />
  </div>
);

const RootErrorComponent = ({ error, reset }: ErrorComponentProps) => {
  const router = useRouter();

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-6">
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

const RootNotFound = () => (
  <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 py-12 text-center">
    <IconBadge icon={<Compass strokeWidth={1.5} />} size="lg" tone="accent" />
    <div className="space-y-1.5">
      <h1 className="text-xl font-semibold tracking-tight text-foreground">页面未找到</h1>
      <p className="text-sm leading-relaxed text-muted">
        当前访问的工作区地址不存在或尚未启用，请返回工作台首页。
      </p>
    </div>
    <Link
      className="studio-press inline-flex h-9 items-center justify-center rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground transition-opacity hover:opacity-90"
      to="/"
    >
      返回工作台
    </Link>
  </main>
);

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  errorComponent: RootErrorComponent,
  notFoundComponent: RootNotFound,
});
