const PARAM_PARENS_RE = /:(\w+)\(\)/g;
const TRAILING_SLASHES_RE = /\/+$/;

/** 归一化 Nuxt/Vue Router 路由模板，排除通配路由并移除空正则参数括号。 */
export const normalizeNuxtRouteTemplate = (path?: string | null): string | undefined => {
  if (!path?.startsWith('/')) return undefined;
  if (path === '/**' || path.includes('(.*)')) return undefined;
  const normalized = path.replaceAll(PARAM_PARENS_RE, ':$1').replace(TRAILING_SLASHES_RE, '');
  return normalized || '/';
};
