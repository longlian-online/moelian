import { redirect } from '@tanstack/react-router';

import { getLastInvalidationReason, refreshSession } from './auth-refresh';
import { useAuthStore } from './auth.store';
import { buildLoginRedirect, DEFAULT_AUTHENTICATED_PATH, LOGIN_PATHNAME } from './redirect';

const ensureHydratedSession = async (): Promise<boolean> => {
  const { authStatus } = useAuthStore.getState();
  if (authStatus === 'authenticated') {
    return true;
  }
  if (authStatus === 'unauthenticated') {
    return false;
  }
  const token = await refreshSession();
  return token !== null || useAuthStore.getState().authStatus === 'authenticated';
};

export const requireAuthenticatedBeforeLoad = async (locationHref: string): Promise<void> => {
  const wasUnknown = useAuthStore.getState().authStatus === 'unknown';
  if (await ensureHydratedSession()) {
    return;
  }
  const preserveRedirect = !wasUnknown || getLastInvalidationReason() !== 'disabled';
  // oxlint-disable-next-line typescript/only-throw-error -- TanStack Router beforeLoad 通过抛出 Redirect 响应触发重定向
  throw redirect({
    to: LOGIN_PATHNAME,
    search: { redirect: preserveRedirect ? buildLoginRedirect(locationHref) : undefined },
    replace: true,
  });
};

export const redirectAuthenticatedFromLogin = async (
  redirectTarget: string | undefined,
): Promise<void> => {
  if (!(await ensureHydratedSession())) {
    return;
  }
  // oxlint-disable-next-line typescript/only-throw-error -- TanStack Router beforeLoad 通过抛出 Redirect 响应触发重定向
  throw redirect({
    href: redirectTarget ?? DEFAULT_AUTHENTICATED_PATH,
    replace: true,
  });
};
