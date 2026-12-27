export const siteMeta = {
  name: 'moelian',
  description: 'moelian，专注百合漫画与小说阅读，陪你在一页页故事里研究一辈子女女关系。',
  foundedYear: 2025,
  inLanguage: 'zh-CN',
  ogLocale: 'zh_CN',
  logoPath: '/icons/pwa-512.png',
  rssPath: '/feed.xml',
  rssTitle: 'moelian 最新更新',
} as const;

export const formatCopyrightYearRange = (
  currentYear: number,
  foundedYear: number = siteMeta.foundedYear,
): string => (currentYear > foundedYear ? `${foundedYear}-${currentYear}` : `${foundedYear}`);

export const SEO_ROBOTS = {
  index: 'index, follow, max-image-preview:large',
  noindex: 'noindex, follow',
} as const;

export const OG_IMAGE_DIMENSIONS = {
  width: 1200,
  height: 630,
} as const;

export const SITE_SEO_JSONLD_KEY = 'moelian-site-jsonld';
export const PAGE_SEO_JSONLD_KEY = 'moelian-page-jsonld';
export const PAGE_CANONICAL_LINK_KEY = 'moelian-canonical';
export const SITE_RSS_LINK_KEY = 'moelian-rss-feed';
