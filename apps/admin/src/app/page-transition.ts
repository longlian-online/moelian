import type { AnyRouter } from '@tanstack/react-router';

import { LOGIN_PATHNAME } from '@/features/auth/redirect';

export const APP_NAV_PATHS = ['/', '/works', '/tags', '/feedback', '/admins'] as const;

export type AppNavPath = (typeof APP_NAV_PATHS)[number];

type RouterViewTransitionOptions = Exclude<
  NonNullable<AnyRouter['options']['defaultViewTransition']>,
  boolean
>;

const STUDIO_TRANSITION_SCOPE = 'page-studio';
const UA_TRANSITION_GUARD_WINDOW_MS = 150;
const WORK_CREATE_PATH = '/works/new';
const WORK_STUDIO_PREFIX = '/works/';
const TRAILING_SLASH_RE = /\/+$/;

export type PageTransitionType =
  | 'page-up'
  | 'page-down'
  | 'page-forward'
  | 'page-back'
  | 'page-fade'
  | 'page-auth';

export interface PageTransitionLocationInput {
  fromPathname?: string;
  toPathname: string;
  pathChanged: boolean;
}

type RouteLocationDescriptor =
  | { kind: 'auth' }
  | { kind: 'top'; index: number }
  | { kind: 'work-create' }
  | { kind: 'work-studio' }
  | { kind: 'unknown' };

const TOP_NAV_INDEX_MAP: ReadonlyMap<string, number> = new Map(
  APP_NAV_PATHS.map((path, index) => [path, index]),
);

const normalizePathname = (pathname: string): string => {
  if (pathname === '' || pathname === '/') {
    return '/';
  }
  const trimmed = pathname.replace(TRAILING_SLASH_RE, '');
  return trimmed === '' ? '/' : trimmed;
};

const describeRouteLocation = (pathname: string): RouteLocationDescriptor => {
  const normalized = normalizePathname(pathname);
  if (normalized === LOGIN_PATHNAME) {
    return { kind: 'auth' };
  }
  const topIndex = TOP_NAV_INDEX_MAP.get(normalized);
  if (topIndex !== undefined) {
    return { kind: 'top', index: topIndex };
  }
  if (normalized === WORK_CREATE_PATH) {
    return { kind: 'work-create' };
  }
  if (
    normalized.startsWith(WORK_STUDIO_PREFIX) &&
    !normalized.slice(WORK_STUDIO_PREFIX.length).includes('/')
  ) {
    return { kind: 'work-studio' };
  }
  return { kind: 'unknown' };
};

export const classifyPageTransition = ({
  fromPathname,
  toPathname,
  pathChanged,
}: PageTransitionLocationInput): PageTransitionType | false => {
  if (!pathChanged || fromPathname === undefined) {
    return false;
  }

  const normalizedFrom = normalizePathname(fromPathname);
  const normalizedTo = normalizePathname(toPathname);
  if (normalizedFrom === normalizedTo) {
    return false;
  }

  const from = describeRouteLocation(normalizedFrom);
  const to = describeRouteLocation(normalizedTo);

  if (from.kind === 'auth' || to.kind === 'auth') {
    return 'page-auth';
  }
  if (from.kind === 'unknown' || to.kind === 'unknown') {
    return 'page-fade';
  }
  if (from.kind === 'top' && to.kind === 'top') {
    return to.index > from.index ? 'page-down' : 'page-up';
  }
  if (from.kind === 'top') {
    return 'page-forward';
  }
  if (to.kind === 'top') {
    return 'page-back';
  }
  if (from.kind === 'work-create' && to.kind === 'work-studio') {
    return 'page-forward';
  }
  return 'page-fade';
};

export const resolveViewTransitionTypeList = (
  input: PageTransitionLocationInput,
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

let lastUAVisualTransitionAt = 0;

const handlePopStateForUAVisualTransition = (event: PopStateEvent): void => {
  if (event.hasUAVisualTransition) {
    lastUAVisualTransitionAt = Date.now();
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
  if (lastUAVisualTransitionAt === 0) {
    return false;
  }
  const elapsed = Date.now() - lastUAVisualTransitionAt;
  lastUAVisualTransitionAt = 0;
  return elapsed >= 0 && elapsed <= UA_TRANSITION_GUARD_WINDOW_MS;
};

export const createRouterViewTransitionOptions = (): RouterViewTransitionOptions | false => {
  if (!isTypedViewTransitionSupported()) {
    return false;
  }
  return {
    types: ({ fromLocation, toLocation, pathChanged }) => {
      if (document.visibilityState === 'hidden' || consumeUAVisualTransitionSkip()) {
        return false;
      }
      return resolveViewTransitionTypeList({
        fromPathname: fromLocation?.pathname,
        toPathname: toLocation.pathname,
        pathChanged,
      });
    },
  };
};
