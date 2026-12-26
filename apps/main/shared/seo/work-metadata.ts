import { ContentType, LengthType, SerialStatus, TagKind } from '@moelian/contracts/common';
import type { WorkTagBadge } from '@moelian/contracts/common';

const WHITESPACE_RE = /\s+/g;
const TRAILING_PUNCTUATION_RE = /[，,、；;：:\s]+$/u;
const GRAPHEME_SEGMENTER = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });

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
  title: string;
  author: string;
  group?: string | null;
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
export const truncateSeoDescription = (text: string, maxLength = 160): string => {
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

export const buildWorkSeoDescription = (work: WorkSeoSummaryInput, maxLength = 160): string => {
  const title = work.title.trim();
  const author = work.author.trim();
  const group = work.group?.trim() ?? '';
  const genreTags = extractSeoGenreTags(work.tags);

  const headerParts: Array<string> = [];
  if (title.length > 0) headerParts.push(title);
  if (author.length > 0) headerParts.push(`作者：${author}`);
  if (group.length > 0) headerParts.push(group);
  if (genreTags.length > 0) headerParts.push(`标签：${genreTags.join('、')}`);

  const unit = work.contentType === ContentType.Manga ? '话' : '章';
  const metaParts: Array<string> = [];
  if (work.publishedChapterCount > 0) {
    metaParts.push(`共${work.publishedChapterCount}${unit}`);
  }
  metaParts.push(SERIAL_STATUS_LABEL[work.serialStatus]);
  metaParts.push(`${LENGTH_TYPE_LABEL[work.lengthType]}${CONTENT_TYPE_LABEL[work.contentType]}`);

  const synopsis = work.description.replace(WHITESPACE_RE, ' ').trim();
  const sentences: Array<string> = [];
  if (headerParts.length > 0) sentences.push(`${headerParts.join('，')}。`);
  if (metaParts.length > 0) sentences.push(`${metaParts.join('，')}。`);
  if (synopsis.length > 0) sentences.push(synopsis);

  return truncateSeoDescription(sentences.join(''), maxLength);
};

/** 社媒分享摘要优先展示简介正文，无简介时退回不含书名/作者与结局标签的紧凑元信息。 */
export const buildWorkOgDescription = (work: WorkSeoSummaryInput, maxLength = 120): string => {
  const synopsis = work.description.replace(WHITESPACE_RE, ' ').trim();
  if (synopsis.length > 0) {
    return truncateSeoDescription(synopsis, maxLength);
  }

  const unit = work.contentType === ContentType.Manga ? '话' : '章';
  const genreTags = extractSeoGenreTags(work.tags);
  const fallbackParts: Array<string> = [];
  if (work.publishedChapterCount > 0) {
    fallbackParts.push(`共${work.publishedChapterCount}${unit}`);
  }
  fallbackParts.push(SERIAL_STATUS_LABEL[work.serialStatus]);
  fallbackParts.push(
    `${LENGTH_TYPE_LABEL[work.lengthType]}${CONTENT_TYPE_LABEL[work.contentType]}`,
  );
  if (genreTags.length > 0) {
    fallbackParts.push(`标签：${genreTags.join('、')}`);
  }

  return truncateSeoDescription(`${fallbackParts.join('，')}。`, maxLength);
};
