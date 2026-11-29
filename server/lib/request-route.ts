import type { H3Event } from 'h3';

import { normalizeNuxtRouteTemplate } from '#shared/routeTemplate';

const EXACT_ROUTE_WHITELIST = new Set([
  '/',
  '/login',
  '/favicon.ico',
  '/manifest.json',
  '/apple-touch-icon.png',
  '/__nuxt_error',
]);

/** 解析当前请求的低基数路由模板，避免出现空路由或页面通配符。 */
export const resolveRequestRoute = (event: H3Event): string => {
  const matchedPath = event.context.matchedRoute?.path;
  if (matchedPath && matchedPath !== '/**') return matchedPath;

  const rawNuxtRoute = event.context.nuxtRoute;
  if (rawNuxtRoute === 'unmatched') return 'unmatched';
  const nuxtRoute = normalizeNuxtRouteTemplate(rawNuxtRoute);
  if (nuxtRoute) return nuxtRoute;

  const rawPath = event.path.length > 0 ? event.path : (event.node.req.url ?? '');
  const pathname = rawPath.split('?')[0] ?? '';
  if (EXACT_ROUTE_WHITELIST.has(pathname)) return pathname;
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return '/admin/**';
  if (pathname === '/api/admin' || pathname.startsWith('/api/admin/')) return '/api/admin/**';
  if (pathname.startsWith('/_nuxt/')) return '/_nuxt/**';
  if (pathname.startsWith('/icons/')) return '/icons/**';
  if (pathname.startsWith('/fonts/')) return '/fonts/**';
  if (pathname.startsWith('/bookmarks/')) return '/bookmarks/**';
  if (pathname.startsWith('/community/')) return '/community/**';

  return 'unmatched';
};
