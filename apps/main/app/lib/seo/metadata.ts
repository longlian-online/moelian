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

const TITLE_PREFIX = `${siteMeta.name} - `;
const TITLE_SUFFIX = ` - ${siteMeta.name}`;
const MAX_CLASSIFY_OVERVIEW_TAGS = 4;
const MAX_CLASSIFY_SAMPLE_WORKS = 2;

export const SEO_SECTION_TITLES = {
  manga: '百合漫画',
  novel: '百合小说',
  classify: '作品分类',
} as const;

const SEO_SECTION_DESCRIPTIONS = {
  manga: siteMeta.description,
  novel: '收录短中长篇百合小说，纯净排版、流畅连读，陪你在一页页故事里研究一辈子女女关系。',
  classify: '按题材与结局标签浏览全部百合漫画与小说，发现合胃口的好故事。',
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

export const formatBrandTitle = (label?: string | null): string => {
  const trimmed = label?.trim() ?? '';
  if (trimmed.length === 0 || trimmed === siteMeta.name) return siteMeta.name;
  if (trimmed.startsWith(TITLE_PREFIX)) return trimmed;
  return `${TITLE_PREFIX}${trimmed}`;
};

export const formatPageTitle = (pageTitle?: string | null): string => {
  const trimmed = pageTitle?.trim() ?? '';
  if (trimmed.length === 0 || trimmed === siteMeta.name) return siteMeta.name;
  if (trimmed.startsWith(TITLE_PREFIX) || trimmed.endsWith(TITLE_SUFFIX)) return trimmed;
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

export const buildClassifyOverviewSeoDescription = (
  topTagNames?: ReadonlyArray<string>,
): string => {
  const sampleTags = dedupeTrimmed(topTagNames ?? []).slice(0, MAX_CLASSIFY_OVERVIEW_TAGS);
  if (sampleTags.length === 0) return SEO_SECTION_DESCRIPTIONS.classify;
  return truncateSeoDescription(`涵盖${sampleTags.join('、')}等题材标签，浏览全部百合漫画与小说。`);
};

export const buildClassifyTagSeoDescription = (
  tagNames: ReadonlyArray<string>,
  totalWorks?: number,
  sampleWorkTitles?: ReadonlyArray<string>,
): string => {
  const cleaned = dedupeTrimmed(tagNames);
  if (cleaned.length === 0) {
    return '按题材与类型筛选浏览全部百合漫画与小说，发现合胃口的好故事。';
  }
  const label = cleaned.join('、');
  const samples = dedupeTrimmed(sampleWorkTitles ?? []).slice(0, MAX_CLASSIFY_SAMPLE_WORKS);
  if (totalWorks !== undefined && totalWorks > 0) {
    if (samples.length > 0) {
      const sampleTail = totalWorks > samples.length ? '等' : '';
      return truncateSeoDescription(
        `收录 ${totalWorks} 部「${label}」百合漫画与小说，包含${samples.map((title) => `《${title}》`).join('')}${sampleTail}。`,
      );
    }
    return truncateSeoDescription(
      `收录 ${totalWorks} 部「${label}」百合漫画与小说，按更新浏览全部作品。`,
    );
  }
  if (samples.length > 0) {
    return truncateSeoDescription(
      `浏览「${label}」百合漫画与小说，包含${samples.map((title) => `《${title}》`).join('')}等。`,
    );
  }
  return truncateSeoDescription(`浏览「${label}」分类下的百合漫画与小说，发现合胃口的好故事。`);
};
