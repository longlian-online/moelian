import { siteMeta } from '#shared/seo/site-meta';
import { resolveSiteOrigin } from '#shared/utils/site-origin';

interface SiteConfigStackLike {
  push: (input: {
    _context: string;
    _priority: number;
    url: string;
    name: string;
    description: string;
    defaultLocale: string;
  }) => unknown;
}

export interface SiteConfigInitContextLike {
  event?: {
    context?: {
      siteConfigNitroOrigin?: unknown;
    };
  };
  siteConfig: SiteConfigStackLike;
}

export const syncSiteConfigFromRuntime = (ctx: SiteConfigInitContextLike): string => {
  const config = ctx.event
    ? useRuntimeConfig(ctx.event as Parameters<typeof useRuntimeConfig>[0])
    : useRuntimeConfig();
  const configuredOrigin = resolveSiteOrigin(config.public.siteUrl, '');
  const rawNitroOrigin = ctx.event?.context?.siteConfigNitroOrigin;
  const fallbackOrigin = typeof rawNitroOrigin === 'string' ? rawNitroOrigin : '';
  const resolvedOrigin = resolveSiteOrigin(configuredOrigin, fallbackOrigin);

  // 钉死 siteConfigNitroOrigin 为规范站点 Origin，阻断 X-Forwarded-Host 影响 OG 资源解析。
  if (configuredOrigin.length > 0 && ctx.event?.context) {
    ctx.event.context.siteConfigNitroOrigin = configuredOrigin;
  }

  ctx.siteConfig.push({
    _context: 'moelian:site-config-bridge',
    // 高于 runtime(0) 与 nitro(-4)，确保 NUXT_PUBLIC_SITE_URL 成为 OG/SiteConfig 唯一域名真源。
    _priority: 1,
    url: resolvedOrigin,
    name: siteMeta.name,
    description: siteMeta.description,
    defaultLocale: siteMeta.inLanguage,
  });

  return resolvedOrigin;
};

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('site-config:init', (ctx) => {
    syncSiteConfigFromRuntime(ctx);
  });
});
