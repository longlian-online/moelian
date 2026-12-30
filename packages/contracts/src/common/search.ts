import { T2S_CHAR_MAP_SOURCE, T2S_CHAR_MAP_TARGET } from './search-char-map.ts';

const INVISIBLE_FORMAT_RE = /[\u200b-\u200f\u2060\ufeff]+/gu;
const WHITESPACE_RE = /\s/u;
const SEARCH_STRIP_RE =
  // eslint-disable-next-line no-control-regex -- 显式剥离空白、控制字符、标点与装饰符号，保留全语种文字与日文长音/迭代符
  /[\u0000-\u002f\u003a-\u0040\u005b-\u0060\u007b-\u00bf\u00d7\u00f7\u2000-\u206f\u2190-\u27bf\u3000-\u3004\u3006-\u303f\u30fb\ufe10-\ufe6f\ufeff\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65\uffe0-\uffef\u{1f000}-\u{1faff}]+/gu;
const CJK_OR_KANA_SINGLE_RE =
  /^[\u3005\u3041-\u3096\u309d-\u309f\u30a1-\u30fa\u30fc-\u30ff\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u{20000}-\u{323af}]$/u;
const ALL_HAN_RE = /^[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u{20000}-\u{323af}]+$/u;
const MAX_SEARCH_TERMS = 12;

const toCodePoints = (value: string): Array<string> => {
  const chars: Array<string> = [];
  for (const ch of value) {
    chars.push(ch);
  }
  return chars;
};

const codePointLength = (value: string): number => {
  let count = 0;
  for (const _ of value) {
    count++;
  }
  return count;
};

const T2S_MAP: ReadonlyMap<string, string> = (() => {
  const sources = toCodePoints(T2S_CHAR_MAP_SOURCE);
  const targets = toCodePoints(T2S_CHAR_MAP_TARGET);
  const map = new Map<string, string>();
  for (let i = 0; i < sources.length; i++) {
    const src = sources[i];
    const dst = targets[i];
    if (src !== undefined && dst !== undefined) {
      map.set(src, dst);
    }
  }
  return map;
})();

const WORD_SEGMENTER = new Intl.Segmenter('zh-CN', { granularity: 'word' });
const GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const dedupePreserveOrder = (items: Array<string>): Array<string> => {
  const seen = new Set<string>();
  const result: Array<string> = [];
  for (const item of items) {
    if (!seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  }
  return result;
};

const normalizeRaw = (input: string): string => {
  if (input.length === 0) return '';
  const lowered = input
    .normalize('NFKC')
    .replace(INVISIBLE_FORMAT_RE, '')
    .toLowerCase()
    .replaceAll('ς', 'σ');
  let out = '';
  for (const ch of lowered) {
    out += T2S_MAP.get(ch) ?? ch;
  }
  return out;
};

/** 搜索归一化与去标点清洗（TS 单一真源）：NFKC + 小写 + 繁转简 + 剥离空白、标点与装饰符。 */
export const compactSearchText = (input: string): string =>
  normalizeRaw(input).replace(SEARCH_STRIP_RE, '');

export interface WorkSearchCompactFields {
  search_title_compact: string;
  search_author_compact: string;
  search_group_compact: string;
}

/** 计算作品三字段去标点检索列，供建改接口、存量回填与开发 Seed 共用。 */
export const buildWorkSearchCompactFields = (input: {
  title: string;
  author: string;
  group?: string | null;
}): WorkSearchCompactFields => ({
  search_title_compact: compactSearchText(input.title),
  search_author_compact: compactSearchText(input.author),
  search_group_compact: compactSearchText(input.group ?? ''),
});

const segmentChunk = (chunk: string): Array<string> => {
  const rawSegments: Array<string> = [];
  for (const part of WORD_SEGMENTER.segment(chunk)) {
    const cleaned = part.segment.replace(SEARCH_STRIP_RE, '');
    if (cleaned.length > 0) {
      rawSegments.push(cleaned);
    }
  }
  if (rawSegments.length <= 1) {
    return rawSegments;
  }

  // 相邻单字汉字/假名碎片两两合并，保留奇数末尾单字与非 CJK 单字符防止 T4 信息丢失。
  const merged: Array<string> = [];
  for (let i = 0; i < rawSegments.length; i++) {
    const current = rawSegments[i];
    if (current === undefined) continue;
    const next = rawSegments[i + 1];
    if (
      next !== undefined &&
      CJK_OR_KANA_SINGLE_RE.test(current) &&
      CJK_OR_KANA_SINGLE_RE.test(next)
    ) {
      merged.push(current + next);
      i++;
    } else {
      merged.push(current);
    }
  }
  return merged;
};

export type WorkSearchMode = 'empty' | 'symbol_only' | 'single_char' | 'full';

export interface ParsedWorkSearchQuery {
  mode: WorkSearchMode;
  symbolQuery: string;
  compactQuery: string;
  compactLength: number;
  fullTerms: Array<string>;
  partialTerms: Array<string>;
  canRelaxPartial: boolean;
  /** T5-B：无显式空格的纯汉字双词查询允许省略末词时，待匹配的标题结尾首词。 */
  trailingOmissionTerm: string | null;
  /** T6：双字纯汉字缩写查询的首尾两字（仅标题首字一致且后续有序出现次字）。 */
  abbreviationChars: readonly [string, string] | null;
}

const emptyParsedQuery = (
  mode: WorkSearchMode,
  overrides?: Partial<ParsedWorkSearchQuery>,
): ParsedWorkSearchQuery => ({
  mode,
  symbolQuery: '',
  compactQuery: '',
  compactLength: 0,
  fullTerms: [],
  partialTerms: [],
  canRelaxPartial: false,
  trailingOmissionTerm: null,
  abbreviationChars: null,
  ...overrides,
});

/** 共享查询解析：供后端 SQL 召回排序与前端作品级高亮复用同一套词元规则。 */
export const parseWorkSearchQuery = (rawKey: string): ParsedWorkSearchQuery => {
  const trimmed = rawKey.replace(INVISIBLE_FORMAT_RE, '').trim();
  if (trimmed.length === 0) {
    return emptyParsedQuery('empty');
  }

  const normalized = normalizeRaw(trimmed).trim();
  const compactQuery = normalized.replace(SEARCH_STRIP_RE, '');
  const compactLength = codePointLength(compactQuery);
  if (compactLength === 0) {
    return emptyParsedQuery('symbol_only', { symbolQuery: trimmed });
  }

  if (compactLength === 1) {
    return emptyParsedQuery('single_char', {
      compactQuery,
      compactLength: 1,
      fullTerms: [compactQuery],
    });
  }

  const rawChunks = normalized.split(SEARCH_STRIP_RE).filter((term) => term.length > 0);
  const hasExplicitWhitespace = rawChunks.length >= 2 && WHITESPACE_RE.test(normalized);
  // 显式空格保留手输词界（避免「恋人 百合汉化组」拆出多个汉化组子词误放宽）；无空格但含标点仍按分片分词。
  const segmentedTerms = hasExplicitWhitespace
    ? null
    : rawChunks.flatMap((chunk) => segmentChunk(chunk));
  const fullTerms = dedupePreserveOrder(hasExplicitWhitespace ? rawChunks : (segmentedTerms ?? []));

  // 超长多词查询跳过 LATERAL 词元展开，仅保留 T1–T3 连续匹配。
  if (fullTerms.length > MAX_SEARCH_TERMS) {
    return emptyParsedQuery('full', { compactQuery, compactLength });
  }

  const validPartialCandidates = fullTerms.filter((term) => codePointLength(term) >= 2);
  const partialTerms = validPartialCandidates.filter(
    (term) => !validPartialCandidates.some((other) => other !== term && other.includes(term)),
  );

  const isAllHan = ALL_HAN_RE.test(compactQuery);

  let trailingOmissionTerm: string | null = null;
  if (
    !hasExplicitWhitespace &&
    isAllHan &&
    segmentedTerms?.length === 2 &&
    fullTerms.length === 2
  ) {
    const [firstTerm, secondTerm] = fullTerms;
    if (
      firstTerm !== undefined &&
      secondTerm !== undefined &&
      codePointLength(firstTerm) >= 2 &&
      codePointLength(secondTerm) >= 2 &&
      codePointLength(firstTerm) * 2 >= compactLength
    ) {
      trailingOmissionTerm = firstTerm;
    }
  }

  let abbreviationChars: readonly [string, string] | null = null;
  if (!hasExplicitWhitespace && rawChunks.length === 1 && isAllHan && compactLength === 2) {
    const chars = toCodePoints(compactQuery);
    const first = chars[0];
    const second = chars[1];
    if (first !== undefined && second !== undefined) {
      abbreviationChars = [first, second];
    }
  }

  return {
    mode: 'full',
    symbolQuery: '',
    compactQuery,
    compactLength,
    fullTerms,
    partialTerms,
    canRelaxPartial: fullTerms.length >= 3 && partialTerms.length >= 2,
    trailingOmissionTerm,
    abbreviationChars,
  };
};

export interface HighlightSegment {
  offset: number;
  text: string;
  highlighted: boolean;
}

export type WorkSearchMatchedField = 'title' | 'author' | 'group';

export interface WorkSearchMatch {
  title: Array<HighlightSegment>;
  author: Array<HighlightSegment>;
  group: Array<HighlightSegment>;
  fieldTiers: Record<WorkSearchMatchedField, number>;
}

interface CharSpan {
  start: number;
  end: number;
}

interface IndexedCompactField {
  raw: string;
  compactChars: Array<string>;
  compactText: string;
  compactSpans: Array<CharSpan>;
}

const plainSegments = (raw: string): Array<HighlightSegment> =>
  raw.length === 0 ? [] : [{ offset: 0, text: raw, highlighted: false }];

const highlightRawSubstring = (raw: string, needle: string): Array<HighlightSegment> | null => {
  if (raw.length === 0 || needle.length === 0) return null;
  let idx = raw.indexOf(needle);
  if (idx < 0) return null;

  const segments: Array<HighlightSegment> = [];
  let cursor = 0;
  while (idx >= 0) {
    if (idx > cursor) {
      segments.push({ offset: cursor, text: raw.slice(cursor, idx), highlighted: false });
    }
    segments.push({ offset: idx, text: raw.slice(idx, idx + needle.length), highlighted: true });
    cursor = idx + needle.length;
    idx = raw.indexOf(needle, cursor);
  }
  if (cursor < raw.length) {
    segments.push({ offset: cursor, text: raw.slice(cursor), highlighted: false });
  }
  return segments;
};

const indexCompactField = (raw: string): IndexedCompactField => {
  if (raw.length === 0) {
    return { raw, compactChars: [], compactText: '', compactSpans: [] };
  }
  const compactChars: Array<string> = [];
  const compactSpans: Array<CharSpan> = [];
  for (const part of GRAPHEME_SEGMENTER.segment(raw)) {
    const compacted = compactSearchText(part.segment);
    if (compacted.length === 0) continue;
    const span: CharSpan = { start: part.index, end: part.index + part.segment.length };
    for (const ch of compacted) {
      compactChars.push(ch);
      compactSpans.push(span);
    }
  }
  return { raw, compactChars, compactText: compactChars.join(''), compactSpans };
};

const markSubstringOccurrences = (
  haystackChars: Array<string>,
  needleChars: Array<string>,
  mask: Array<boolean>,
): boolean => {
  const nLen = needleChars.length;
  if (nLen === 0 || nLen > haystackChars.length) return false;
  let matched = false;
  for (let i = 0; i <= haystackChars.length - nLen; i++) {
    let allEqual = true;
    for (let j = 0; j < nLen; j++) {
      if (haystackChars[i + j] !== needleChars[j]) {
        allEqual = false;
        break;
      }
    }
    if (allEqual) {
      matched = true;
      for (let j = 0; j < nLen; j++) {
        mask[i + j] = true;
      }
    }
  }
  return matched;
};

const spansToSegments = (
  raw: string,
  spans: Array<CharSpan>,
  mask: Array<boolean>,
): Array<HighlightSegment> => {
  if (raw.length === 0) return [];
  const merged: Array<CharSpan> = [];
  for (let i = 0; i < spans.length; i++) {
    if (!mask[i]) continue;
    const span = spans[i];
    if (span === undefined) continue;
    const prev = merged.at(-1);
    if (prev && span.start <= prev.end) {
      if (span.end > prev.end) prev.end = span.end;
    } else {
      merged.push({ start: span.start, end: span.end });
    }
  }
  if (merged.length === 0) return plainSegments(raw);

  const segments: Array<HighlightSegment> = [];
  let cursor = 0;
  for (const range of merged) {
    if (range.start > cursor) {
      segments.push({ offset: cursor, text: raw.slice(cursor, range.start), highlighted: false });
    }
    if (range.end > range.start) {
      segments.push({
        offset: range.start,
        text: raw.slice(range.start, range.end),
        highlighted: true,
      });
    }
    cursor = range.end;
  }
  if (cursor < raw.length) {
    segments.push({ offset: cursor, text: raw.slice(cursor), highlighted: false });
  }
  return segments;
};

interface FieldEvaluation {
  field: WorkSearchMatchedField;
  indexed: IndexedCompactField;
  tier: number;
  t5HitTerms: Array<string>;
  t6SecondIndex: number;
}

const evaluateField = (
  field: WorkSearchMatchedField,
  indexed: IndexedCompactField,
  parsed: ParsedWorkSearchQuery,
): FieldEvaluation => {
  const compact = indexed.compactText;
  if (compact.length === 0) {
    return { field, indexed, tier: 0, t5HitTerms: [], t6SecondIndex: -1 };
  }
  if (compact === parsed.compactQuery) {
    return { field, indexed, tier: 8, t5HitTerms: [], t6SecondIndex: -1 };
  }
  if (compact.startsWith(parsed.compactQuery)) {
    return { field, indexed, tier: 7, t5HitTerms: [], t6SecondIndex: -1 };
  }
  if (compact.includes(parsed.compactQuery)) {
    return { field, indexed, tier: 6, t5HitTerms: [], t6SecondIndex: -1 };
  }
  if (
    parsed.mode === 'full' &&
    parsed.fullTerms.length >= 2 &&
    parsed.fullTerms.every((term) => compact.includes(term))
  ) {
    return { field, indexed, tier: 5, t5HitTerms: [], t6SecondIndex: -1 };
  }
  if (parsed.canRelaxPartial) {
    const hitTerms = parsed.partialTerms.filter((term) => compact.includes(term));
    let hitChars = 0;
    for (const term of hitTerms) {
      hitChars += codePointLength(term);
    }
    if (
      hitTerms.length >= 2 &&
      Math.min(hitChars, parsed.compactLength) * 2 >= parsed.compactLength
    ) {
      return { field, indexed, tier: 3, t5HitTerms: hitTerms, t6SecondIndex: -1 };
    }
  }
  if (
    field === 'title' &&
    parsed.trailingOmissionTerm !== null &&
    compact.endsWith(parsed.trailingOmissionTerm)
  ) {
    return { field, indexed, tier: 2, t5HitTerms: [], t6SecondIndex: -1 };
  }
  if (
    field === 'title' &&
    parsed.abbreviationChars !== null &&
    indexed.compactChars.length >= 3 &&
    indexed.compactChars[0] === parsed.abbreviationChars[0]
  ) {
    const secondIndex = indexed.compactChars.indexOf(parsed.abbreviationChars[1], 1);
    if (secondIndex >= 2) {
      return { field, indexed, tier: 1, t5HitTerms: [], t6SecondIndex: secondIndex };
    }
  }
  return { field, indexed, tier: 0, t5HitTerms: [], t6SecondIndex: -1 };
};

/** 复用预解析查询结果执行作品级匹配分析，供列表批量/增量高亮避免重复分词。 */
export const analyzeWorkSearchMatchWithParsed = (
  work: { title: string; author: string; group?: string | null },
  parsed: ParsedWorkSearchQuery,
): WorkSearchMatch => {
  const rawFields: Array<{ field: WorkSearchMatchedField; raw: string }> = [
    { field: 'title', raw: work.title },
    { field: 'author', raw: work.author },
    { field: 'group', raw: work.group ?? '' },
  ];
  const fieldTiers: Record<WorkSearchMatchedField, number> = { title: 0, author: 0, group: 0 };

  if (parsed.mode === 'empty') {
    return {
      title: plainSegments(work.title),
      author: plainSegments(work.author),
      group: plainSegments(work.group ?? ''),
      fieldTiers,
    };
  }

  if (parsed.mode === 'symbol_only') {
    const results: Record<WorkSearchMatchedField, Array<HighlightSegment>> = {
      title: [],
      author: [],
      group: [],
    };
    for (const { field, raw } of rawFields) {
      const highlighted = highlightRawSubstring(raw, parsed.symbolQuery);
      if (highlighted) {
        fieldTiers[field] = 6;
        results[field] = highlighted;
      } else {
        results[field] = plainSegments(raw);
      }
    }
    return { ...results, fieldTiers };
  }

  const evaluations = rawFields.map(({ field, raw }) =>
    evaluateField(field, indexCompactField(raw), parsed),
  );
  const bestSingleTier = Math.max(...evaluations.map((item) => item.tier));

  let hasCrossFieldFull = false;
  if (parsed.mode === 'full' && parsed.fullTerms.length >= 2) {
    const allTermsCovered = parsed.fullTerms.every((term) =>
      evaluations.some((item) => item.indexed.compactText.includes(term)),
    );
    const participatingFieldCount = evaluations.filter((item) =>
      parsed.fullTerms.some((term) => item.indexed.compactText.includes(term)),
    ).length;
    hasCrossFieldFull = allTermsCovered && participatingFieldCount >= 2;
  }
  const bestTier = Math.max(bestSingleTier, hasCrossFieldFull ? 4 : 0);

  const compactNeedle = toCodePoints(parsed.compactQuery);
  const fullTermNeedles = parsed.fullTerms.map((term) => toCodePoints(term));
  const trailingOmissionLen =
    parsed.trailingOmissionTerm !== null ? codePointLength(parsed.trailingOmissionTerm) : 0;
  const results: Record<WorkSearchMatchedField, Array<HighlightSegment>> = {
    title: [],
    author: [],
    group: [],
  };

  for (const { field, indexed, tier, t5HitTerms, t6SecondIndex } of evaluations) {
    const mask = Array<boolean>(indexed.compactChars.length).fill(false);
    let highlighted = false;
    let effectiveTier = 0;

    if (tier >= 6) {
      highlighted = markSubstringOccurrences(indexed.compactChars, compactNeedle, mask);
      effectiveTier = highlighted ? tier : 0;
    } else if (tier === 5 || bestTier === 4) {
      for (const needle of fullTermNeedles) {
        if (markSubstringOccurrences(indexed.compactChars, needle, mask)) {
          highlighted = true;
        }
      }
      effectiveTier = highlighted ? (tier === 5 ? 5 : 4) : 0;
    } else if (tier === 3) {
      for (const term of t5HitTerms) {
        if (markSubstringOccurrences(indexed.compactChars, toCodePoints(term), mask)) {
          highlighted = true;
        }
      }
      effectiveTier = highlighted ? 3 : 0;
    } else if (tier === 2 && trailingOmissionLen > 0) {
      const startIndex = indexed.compactChars.length - trailingOmissionLen;
      if (startIndex >= 0) {
        for (let i = startIndex; i < indexed.compactChars.length; i++) {
          mask[i] = true;
        }
        highlighted = true;
        effectiveTier = 2;
      }
    } else if (tier === 1 && t6SecondIndex >= 2) {
      mask[0] = true;
      mask[t6SecondIndex] = true;
      highlighted = true;
      effectiveTier = 1;
    }

    if (highlighted) {
      fieldTiers[field] = effectiveTier;
      results[field] = spansToSegments(indexed.raw, indexed.compactSpans, mask);
    } else {
      results[field] = plainSegments(indexed.raw);
    }
  }

  return { ...results, fieldTiers };
};

/** 作品级匹配分析与高亮分段：与后端 8 档召回语义对齐，统一实际命中依据与高亮范围。 */
export const analyzeWorkSearchMatch = (
  work: { title: string; author: string; group?: string | null },
  query: string | undefined,
): WorkSearchMatch => analyzeWorkSearchMatchWithParsed(work, parseWorkSearchQuery(query ?? ''));
