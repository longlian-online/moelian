import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';

import { refreshSession } from '@/features/auth/auth-refresh';
import { useAuthStore } from '@/features/auth/auth.store';
import { LoginPage } from '@/features/auth/LoginPage';
import { DEFAULT_AUTHENTICATED_PATH, LoginSearchSchema } from '@/features/auth/redirect';

const LoginRouteComponent = () => {
  const { redirect: redirectTarget } = Route.useSearch();
  const navigate = useNavigate();

  return (
    <LoginPage
      onLoginSuccess={() => {
        void navigate({ href: redirectTarget ?? DEFAULT_AUTHENTICATED_PATH, replace: true });
      }}
    />
  );
};

export const Route = createFileRoute('/login')({
  validateSearch: LoginSearchSchema,
  beforeLoad: async ({ search }) => {
    const { authStatus } = useAuthStore.getState();
    const targetHref = search.redirect ?? DEFAULT_AUTHENTICATED_PATH;

    if (authStatus === 'authenticated') {
      // oxlint-disable-next-line typescript/only-throw-error -- TanStack Router beforeLoad 通过抛出 Redirect 响应触发重定向
      throw redirect({ href: targetHref, replace: true });
    }
    if (authStatus === 'unauthenticated') {
      return;
    }

    const token = await refreshSession();
    if (token !== null || useAuthStore.getState().authStatus === 'authenticated') {
      // oxlint-disable-next-line typescript/only-throw-error -- TanStack Router beforeLoad 通过抛出 Redirect 响应触发重定向
      throw redirect({ href: targetHref, replace: true });
    }
  },
  component: LoginRouteComponent,
});
