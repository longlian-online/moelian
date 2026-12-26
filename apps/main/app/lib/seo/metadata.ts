import { siteMeta } from '#shared/seo/site-meta';
import {
  buildWorkOgDescription,
  buildWorkSeoDescription,
  extractSeoGenreTags,
  truncateSeoDescription,
} from '#shared/seo/work-metadata';

export {
  buildWorkOgDescription,
  buildWorkSeoDescription,
  extractSeoGenreTags,
  truncateSeoDescription,
};

const TITLE_SUFFIX = ` - ${siteMeta.name}`;

export const SEO_SECTION_TITLES = {
  manga: '漫画列表',
  novel: '小说列表',
  classify: '作品分类',
} as const;

const SEO_SECTION_DESCRIPTIONS = {
  manga: '在 moelian 在线阅读精选百合漫画，支持按标签筛选与章节更新追踪，零广告沉浸式阅读体验。',
  novel:
    '在 moelian 在线阅读精选百合小说与轻小说，支持按题材与篇幅发现最新连载与完结作品，零广告纯净阅读。',
  classify:
    '浏览 moelian 全部百合漫画与小说作品分类标签，按校园、日常、奇幻等题材快速发现喜欢的作品。',
} as const;

export const formatPageTitle = (pageTitle?: string | null): string => {
  const trimmed = pageTitle?.trim() ?? '';
  if (trimmed.length === 0 || trimmed === siteMeta.name) return siteMeta.name;
  if (trimmed.endsWith(TITLE_SUFFIX)) return trimmed;
  return `${trimmed}${TITLE_SUFFIX}`;
};

export interface WorkTitleInput {
  title: string;
  author: string;
  group?: string | null;
}

export const formatWorkTitle = (work: WorkTitleInput): string => {
  const parts = [work.title.trim(), work.author.trim(), work.group?.trim() ?? ''].filter(
    (part) => part.length > 0,
  );
  return formatPageTitle(parts.join(' - '));
};

export const formatClassifyTagHeading = (tagNames: ReadonlyArray<string>): string => {
  const cleaned = tagNames.map((name) => name.trim()).filter((name) => name.length > 0);
  const label = cleaned.length > 0 ? cleaned.join('、') : '全部作品';
  return `${label} - ${SEO_SECTION_TITLES.classify}`;
};

export const formatClassifyTagTitle = (tagNames: ReadonlyArray<string>): string =>
  formatPageTitle(formatClassifyTagHeading(tagNames));

export const buildListSeoDescription = (contentType: 'manga' | 'novel'): string =>
  SEO_SECTION_DESCRIPTIONS[contentType];

export const buildClassifyOverviewSeoDescription = (): string => SEO_SECTION_DESCRIPTIONS.classify;

export const buildClassifyTagSeoDescription = (
  tagNames: ReadonlyArray<string>,
  totalWorks?: number,
): string => {
  const cleaned = tagNames.map((name) => name.trim()).filter((name) => name.length > 0);
  if (cleaned.length === 0) {
    return '在 moelian 按题材与类型筛选浏览全部百合漫画与百合小说作品，零广告在线阅读。';
  }
  const countSuffix =
    totalWorks !== undefined && totalWorks > 0 ? `（共收录 ${totalWorks} 部作品）` : '';
  return truncateSeoDescription(
    `在 moelian 浏览「${cleaned.join('、')}」分类下的百合漫画与百合小说${countSuffix}，零广告在线阅读。`,
  );
};
