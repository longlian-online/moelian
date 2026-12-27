import { buildCanonicalUrl, normalizeCanonicalPath } from '#shared/seo/indexability';
import { resolveSiteOrigin } from '#shared/utils/site-origin';
import { ContentType } from '@moelian/contracts/common';

const ABSOLUTE_HTTP_URL_RE = /^https?:\/\//i;

export { buildCanonicalUrl, normalizeCanonicalPath };

export const toAbsoluteUrl = (origin: string, pathOrUrl: string): string => {
  const trimmed = pathOrUrl.trim();
  if (ABSOLUTE_HTTP_URL_RE.test(trimmed)) return trimmed;
  const normalizedOrigin = resolveSiteOrigin(origin, '');
  const prefixedPath = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return `${normalizedOrigin}${prefixedPath}`;
};

export interface WorkCoverCandidate {
  shareCoverUrl?: string | null;
  coverUrl?: string | null;
}

/** 优先使用 Tier 1 公开无签名分享封面，不拼接任何查询串，缺失时回退规范绝对兜底图。 */
export const resolveWorkSeoCoverUrl = (
  work: WorkCoverCandidate | null | undefined,
  siteOrigin: string,
  fallbackPath: string,
): string => {
  const shareCover = work?.shareCoverUrl?.trim();
  if (shareCover) return toAbsoluteUrl(siteOrigin, shareCover);
  const regularCover = work?.coverUrl?.trim();
  if (regularCover) return toAbsoluteUrl(siteOrigin, regularCover);
  return toAbsoluteUrl(siteOrigin, fallbackPath);
};

export const resolveWorkCanonicalPath = (
  contentType: 'manga' | 'novel' | ContentType,
  id: number,
): string => {
  const segment = contentType === 'manga' || contentType === ContentType.Manga ? 'manga' : 'novel';
  return `/${segment}/${id}`;
};

export const resolveTagCanonicalPath = (tagId: number): string => `/classify/${tagId}`;
