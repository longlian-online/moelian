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
const MAX_CLASSIFY_OVERVIEW_TAGS = 4;
const MAX_CLASSIFY_SAMPLE_WORKS = 2;

export const SEO_SECTION_TITLES = {
  manga: '漫画列表',
  novel: '小说列表',
  submissions: '读者投稿',
  classify: '作品分类',
} as const;

const SEO_SECTION_DESCRIPTIONS = {
  manga:
    'moelian 漫画列表，零广告在线阅读百合漫画与小说，支持按题材标签发现连载与完结作品，陪你在一页页故事里研究一辈子女女关系。',
  novel:
    'moelian 小说列表，零广告在线阅读短中长篇百合小说，按题材与连载状态发现好故事，支持纯净排版与连续阅读。',
  submissions: '按最近更新浏览读者投稿的漫画和小说。',
  classify: 'moelian 作品分类总览，按题材标签浏览全部百合漫画与小说，零广告在线发现合胃口的故事。',
} as const;

const dedupeTrimmed = (values: ReadonlyArray<string>): Array<string> => {
  const seen = new Set<string>();
  const result: Array<string> = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
};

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

export const buildListSeoDescription = (contentType: 'manga' | 'novel' | 'submissions'): string =>
  SEO_SECTION_DESCRIPTIONS[contentType];

export const buildClassifyOverviewSeoDescription = (
  topTagNames?: ReadonlyArray<string>,
): string => {
  const sampleTags = dedupeTrimmed(topTagNames ?? []).slice(0, MAX_CLASSIFY_OVERVIEW_TAGS);
  if (sampleTags.length === 0) return SEO_SECTION_DESCRIPTIONS.classify;
  return truncateSeoDescription(
    `moelian 作品分类总览，涵盖${sampleTags.join('、')}等题材标签，零广告在线浏览全部百合漫画与小说。`,
  );
};

export const buildClassifyTagSeoDescription = (
  tagNames: ReadonlyArray<string>,
  totalWorks?: number,
  sampleWorkTitles?: ReadonlyArray<string>,
): string => {
  const cleaned = dedupeTrimmed(tagNames);
  if (cleaned.length === 0) {
    return '在 moelian 按题材与类型筛选浏览全部百合漫画与小说，零广告在线阅读。';
  }
  const label = cleaned.join('、');
  const head =
    totalWorks !== undefined && totalWorks > 0
      ? `moelian「${label}」分类共收录 ${totalWorks} 部百合漫画与小说`
      : `在 moelian 浏览「${label}」分类下的百合漫画与小说`;
  const samples = dedupeTrimmed(sampleWorkTitles ?? []).slice(0, MAX_CLASSIFY_SAMPLE_WORKS);
  const sampleTail = totalWorks === undefined || totalWorks > samples.length ? '等' : '';
  const sampleClause =
    samples.length > 0
      ? `，包含${samples.map((title) => `《${title}》`).join('')}${sampleTail}`
      : '';
  return truncateSeoDescription(`${head}${sampleClause}，零广告在线阅读。`);
};
