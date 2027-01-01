import type { WorkTagBadge } from '@moelian/contracts/common';
import { ContentType, LengthType, SerialStatus, TagKind } from '@moelian/contracts/common';

const WHITESPACE_RE = /\s+/g;
const TRAILING_PUNCTUATION_RE = /[，,、；;：:\s]+$/u;
const GRAPHEME_SEGMENTER = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });
const DEFAULT_SEO_DESCRIPTION_MAX_LENGTH = 90;
const DEFAULT_OG_DESCRIPTION_MAX_LENGTH = 120;
const MAX_DESCRIPTION_GENRE_TAGS = 3;

const LENGTH_TYPE_LABEL: Readonly<Record<LengthType, string>> = {
  [LengthType.Short]: '短篇',
  [LengthType.Medium]: '中篇',
  [LengthType.Long]: '长篇',
};

const CONTENT_TYPE_LABEL: Readonly<Record<ContentType, string>> = {
  [ContentType.Manga]: '漫画',
  [ContentType.Novel]: '小说',
};

const SERIAL_STATUS_LABEL: Readonly<Record<SerialStatus, string>> = {
  [SerialStatus.Serializing]: '连载中',
  [SerialStatus.Completed]: '已完结',
};

export interface WorkSeoSummaryInput {
  contentType: ContentType;
  lengthType: LengthType;
  serialStatus: SerialStatus;
  description: string;
  tags: ReadonlyArray<Pick<WorkTagBadge, 'name' | 'kind'>>;
  publishedChapterCount: number;
}

/** 仅提取非结局的题材标签，避免向搜索引擎、社媒卡片与 RSS 剧透作品结局。 */
export const extractSeoGenreTags = (
  tags: ReadonlyArray<Pick<WorkTagBadge, 'name' | 'kind'>>,
): Array<string> => {
  const seen = new Set<string>();
  const result: Array<string> = [];
  for (const tag of tags) {
    if (tag.kind === TagKind.Ending) continue;
    const name = tag.name.trim();
    if (name.length === 0 || seen.has(name)) continue;
    seen.add(name);
    result.push(name);
  }
  return result;
};

/** 按字素簇安全截断简介文本，避免截断多字节字符或复合表情并在尾部留下悬挂标点。 */
export const truncateSeoDescription = (
  text: string,
  maxLength = DEFAULT_SEO_DESCRIPTION_MAX_LENGTH,
): string => {
  const normalized = text.replace(WHITESPACE_RE, ' ').trim();
  if (normalized.length === 0 || maxLength <= 0) return '';
  const graphemes = Array.from(GRAPHEME_SEGMENTER.segment(normalized), (entry) => entry.segment);
  if (graphemes.length <= maxLength) return normalized;
  if (maxLength === 1) return '…';
  const head = graphemes
    .slice(0, maxLength - 1)
    .join('')
    .replace(TRAILING_PUNCTUATION_RE, '');
  return `${head}…`;
};

const buildCompactWorkMeta = (work: WorkSeoSummaryInput): string => {
  const unit = work.contentType === ContentType.Manga ? '话' : '章';
  const statusParts: Array<string> = [
    `${LENGTH_TYPE_LABEL[work.lengthType]}${CONTENT_TYPE_LABEL[work.contentType]}`,
    SERIAL_STATUS_LABEL[work.serialStatus],
  ];
  if (work.publishedChapterCount > 0) {
    statusParts.push(`共${work.publishedChapterCount}${unit}`);
  }
  const genreTags = extractSeoGenreTags(work.tags).slice(0, MAX_DESCRIPTION_GENRE_TAGS);
  const tagSuffix = genreTags.length > 0 ? `（${genreTags.join('、')}）` : '';
  return `${statusParts.join('·')}${tagSuffix}。`;
};

/** 作品搜索摘要采用紧凑状态头加简介正文，避免复读标题与作者并确保中文摘要黄金区露出剧情。 */
export const buildWorkSeoDescription = (
  work: WorkSeoSummaryInput,
  maxLength = DEFAULT_SEO_DESCRIPTION_MAX_LENGTH,
): string => {
  const compactMeta = buildCompactWorkMeta(work);
  const synopsis = work.description.replace(WHITESPACE_RE, ' ').trim();
  return truncateSeoDescription(
    synopsis.length > 0 ? `${compactMeta}${synopsis}` : compactMeta,
    maxLength,
  );
};

/** 社媒分享摘要优先展示简介正文，无简介时退回不含标题/作者与结局标签的紧凑状态元信息。 */
export const buildWorkOgDescription = (
  work: WorkSeoSummaryInput,
  maxLength = DEFAULT_OG_DESCRIPTION_MAX_LENGTH,
): string => {
  const synopsis = work.description.replace(WHITESPACE_RE, ' ').trim();
  if (synopsis.length > 0) {
    return truncateSeoDescription(synopsis, maxLength);
  }
  return truncateSeoDescription(buildCompactWorkMeta(work), maxLength);
};
