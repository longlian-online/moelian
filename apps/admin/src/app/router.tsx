import { createRouter, Link } from '@tanstack/react-router';

import { routeTree } from '@/routeTree.gen';

const DefaultNotFound = () => (
  <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-4 p-8 text-center">
    <h1 className="text-2xl font-semibold text-foreground">墨莲管理后台 · Slice 0 骨架</h1>
    <p className="text-sm text-muted">当前路由尚未启用，请前往底座实测控制台执行门禁 1 校验。</p>
    <Link
      className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-foreground"
      to="/dev-playground"
    >
      进入 /dev-playground
    </Link>
  </main>
);

export const router = createRouter({
  routeTree,
  defaultNotFoundComponent: DefaultNotFound,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
