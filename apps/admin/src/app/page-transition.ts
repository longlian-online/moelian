import type { AnyRouter } from '@tanstack/react-router';

export type AppNavPath =
  | '/'
  | '/works'
  | '/tags'
  | '/recommendations'
  | '/featured'
  | '/feedback'
  | '/admins'
  | '/rate-limits';

export type RouteTransitionDescriptor =
  | { kind: 'auth' }
  | { kind: 'top'; index: number }
  | { kind: 'work-create' }
  | { kind: 'work-studio' }
  | { kind: 'unknown' };

export interface RouteBreadcrumbStaticData {
  label: string;
  to: '/works';
}

type RouterViewTransitionOptions = Exclude<
  NonNullable<AnyRouter['options']['defaultViewTransition']>,
  boolean
>;

const STUDIO_TRANSITION_SCOPE = 'page-studio';
const UA_TRANSITION_GUARD_WINDOW_MS = 150;
const TRAILING_SLASH_RE = /\/+$/;

export type PageTransitionType =
  | 'page-up'
  | 'page-down'
  | 'page-forward'
  | 'page-back'
  | 'page-fade'
  | 'page-auth';

export interface PageTransitionInput {
  fromPathname?: string;
  toPathname: string;
  pathChanged: boolean;
  fromDescriptor: RouteTransitionDescriptor;
  toDescriptor: RouteTransitionDescriptor;
}

const normalizePathname = (pathname: string): string => {
  if (pathname === '' || pathname === '/') {
    return '/';
  }
  const trimmed = pathname.replace(TRAILING_SLASH_RE, '');
  return trimmed === '' ? '/' : trimmed;
};

export const resolveRouteTransitionDescriptor = (
  router: Pick<AnyRouter, 'getMatchedRoutes'>,
  pathname: string,
): RouteTransitionDescriptor => {
  const [matchedRoutes, , foundRoute] = router.getMatchedRoutes(normalizePathname(pathname));
  if (foundRoute === undefined) {
    return { kind: 'unknown' };
  }
  for (let index = matchedRoutes.length - 1; index >= 0; index -= 1) {
    const transition = matchedRoutes[index]?.options.staticData?.transition;
    if (transition !== undefined) {
      return transition;
    }
  }
  return { kind: 'unknown' };
};

export const classifyPageTransition = ({
  fromPathname,
  toPathname,
  pathChanged,
  fromDescriptor,
  toDescriptor,
}: PageTransitionInput): PageTransitionType | false => {
  if (!pathChanged || fromPathname === undefined) {
    return false;
  }

  const normalizedFrom = normalizePathname(fromPathname);
  const normalizedTo = normalizePathname(toPathname);
  if (normalizedFrom === normalizedTo) {
    return false;
  }

  if (fromDescriptor.kind === 'auth' || toDescriptor.kind === 'auth') {
    return 'page-auth';
  }
  if (fromDescriptor.kind === 'unknown' || toDescriptor.kind === 'unknown') {
    return 'page-fade';
  }
  if (fromDescriptor.kind === 'top' && toDescriptor.kind === 'top') {
    return toDescriptor.index > fromDescriptor.index ? 'page-down' : 'page-up';
  }
  if (fromDescriptor.kind === 'top') {
    return 'page-forward';
  }
  if (toDescriptor.kind === 'top') {
    return 'page-back';
  }
  if (fromDescriptor.kind === 'work-create' && toDescriptor.kind === 'work-studio') {
    return 'page-forward';
  }
  return 'page-fade';
};

export const resolveViewTransitionTypeList = (
  input: PageTransitionInput,
): Array<string> | false => {
  const type = classifyPageTransition(input);
  if (type === false) {
    return false;
  }
  return type === 'page-auth' ? [type] : [STUDIO_TRANSITION_SCOPE, type];
};

export const isTypedViewTransitionSupported = (): boolean =>
  typeof window !== 'undefined' &&
  typeof document !== 'undefined' &&
  typeof document.startViewTransition === 'function' &&
  typeof CSS !== 'undefined' &&
  typeof CSS.supports === 'function' &&
  CSS.supports('selector(:active-view-transition-type(a))');

let lastUAVisualTransitionAt: number | null = null;

const handlePopStateForUAVisualTransition = (event: PopStateEvent): void => {
  if (event.hasUAVisualTransition) {
    lastUAVisualTransitionAt = performance.now();
  }
};

export const installUAVisualTransitionGuard = (): (() => void) => {
  if (typeof window === 'undefined') {
    return () => {};
  }
  window.addEventListener('popstate', handlePopStateForUAVisualTransition, true);
  return () => {
    window.removeEventListener('popstate', handlePopStateForUAVisualTransition, true);
  };
};

const consumeUAVisualTransitionSkip = (): boolean => {
  if (lastUAVisualTransitionAt === null) {
    return false;
  }
  const elapsed = performance.now() - lastUAVisualTransitionAt;
  lastUAVisualTransitionAt = null;
  return elapsed >= 0 && elapsed <= UA_TRANSITION_GUARD_WINDOW_MS;
};

export const createRouterViewTransitionOptions = (
  getRouter: () => Pick<AnyRouter, 'getMatchedRoutes'> | null,
): RouterViewTransitionOptions | false => {
  if (!isTypedViewTransitionSupported()) {
    return false;
  }
  return {
    types: ({ fromLocation, toLocation, pathChanged }) => {
      if (document.visibilityState === 'hidden' || consumeUAVisualTransitionSkip()) {
        return false;
      }
      if (!pathChanged || fromLocation === undefined) {
        return false;
      }
      const router = getRouter();
      if (router === null) {
        return false;
      }
      return resolveViewTransitionTypeList({
        fromPathname: fromLocation.pathname,
        toPathname: toLocation.pathname,
        pathChanged,
        fromDescriptor: resolveRouteTransitionDescriptor(router, fromLocation.pathname),
        toDescriptor: resolveRouteTransitionDescriptor(router, toLocation.pathname),
      });
    },
  };
};
