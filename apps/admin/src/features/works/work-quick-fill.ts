import type { AdminTagAllItem } from '@moelian/contracts/admin';
import {
  ContentType,
  LengthType,
  SerialStatus,
  splitClassificationTags,
} from '@moelian/contracts/common';

import { CONTENT_TYPE_LABELS, LENGTH_TYPE_LABELS, SERIAL_STATUS_LABELS } from './work-display';
import {
  DEFAULT_CREATE_WORK_VALUES,
  WORK_AUTHOR_MAX_LENGTH,
  WORK_DESCRIPTION_MAX_LENGTH,
  WORK_GROUP_MAX_LENGTH,
  WORK_TITLE_MAX_LENGTH,
} from './work-form.schema';
import type { WorkFormValues } from './work-form.schema';

export type QuickFillFieldKey = keyof WorkFormValues;
export type QuickFillConflictPolicy = 'skip' | 'overwrite';

type QuickFillParsedValue =
  | { field: 'title'; value: string }
  | { field: 'author'; value: string }
  | { field: 'group'; value: string }
  | { field: 'contentType'; value: ContentType }
  | { field: 'lengthType'; value: LengthType }
  | { field: 'serialStatus'; value: SerialStatus }
  | { field: 'description'; value: string }
  | { field: 'endingTagId'; value: number | null }
  | { field: 'genreTagIds'; value: Array<number> };

export type QuickFillPatch = Partial<WorkFormValues>;

interface QuickFillParsedEntry {
  field: QuickFillFieldKey;
  label: string;
  rawValue: string;
  status: 'valid' | 'error';
  parsedValue?: QuickFillParsedValue;
  displayValue: string;
  error?: string;
  warnings: Array<string>;
}

export interface QuickFillParseResult {
  isEmpty: boolean;
  entries: Array<QuickFillParsedEntry>;
  warnings: Array<string>;
}

export type QuickFillPlanAction = 'fill' | 'overwrite' | 'skip' | 'unchanged' | 'error';

interface QuickFillPlannedEntry {
  entry: QuickFillParsedEntry;
  action: QuickFillPlanAction;
  hasConflict: boolean;
  currentDisplayValue: string | null;
}

export interface QuickFillApplyPlan {
  items: Array<QuickFillPlannedEntry>;
  patch: QuickFillPatch;
  appliedCount: number;
  conflictCount: number;
  skippedCount: number;
  unchangedCount: number;
  errorCount: number;
}

export interface ParseWorkQuickFillOptions {
  tags: ReadonlyArray<AdminTagAllItem>;
  tagsReady: boolean;
  tagsError: boolean;
}

export interface QuickFillFieldGuideItem {
  readonly label: string;
  readonly aliases: string;
  readonly hint: string;
}

const WORK_TAG_MAX_COUNT = 50;

const FIELD_ORDER: ReadonlyArray<QuickFillFieldKey> = [
  'title',
  'author',
  'group',
  'contentType',
  'lengthType',
  'serialStatus',
  'endingTagId',
  'genreTagIds',
  'description',
];

const QUICK_FILL_FIELD_LABELS: Readonly<Record<QuickFillFieldKey, string>> = {
  title: '书名',
  author: '作者',
  group: '汉化组',
  contentType: '作品类型',
  lengthType: '篇幅',
  serialStatus: '连载态',
  endingTagId: '结局标签',
  genreTagIds: '题材标签',
  description: '简介',
};

export const WORK_QUICK_FILL_TEMPLATE = [
  '书名：',
  '作者：',
  '汉化组：',
  '作品类型：漫画',
  '篇幅：短篇',
  '连载态：连载中',
  '结局标签：',
  '题材标签：',
  '简介：',
].join('\n');

export const WORK_QUICK_FILL_FIELD_GUIDE: ReadonlyArray<QuickFillFieldGuideItem> = [
  { label: '书名', aliases: '标题 / 作品名', hint: `必填，最多 ${WORK_TITLE_MAX_LENGTH} 字` },
  { label: '作者', aliases: '原作者', hint: `必填，最多 ${WORK_AUTHOR_MAX_LENGTH} 字` },
  { label: '汉化组', aliases: '社团 / 翻译组', hint: `选填，最多 ${WORK_GROUP_MAX_LENGTH} 字` },
  { label: '作品类型', aliases: '类型 / 分类', hint: '漫画 / 小说' },
  { label: '篇幅', aliases: '长短篇', hint: '短篇 / 中篇 / 长篇' },
  { label: '连载态', aliases: '连载状态 / 状态', hint: '连载中 / 已完结' },
  { label: '结局标签', aliases: '结局', hint: '单选，匹配已有结局标签' },
  { label: '题材标签', aliases: '标签 / 题材', hint: '多选，用顿号/逗号/斜杠分隔' },
  {
    label: '简介',
    aliases: '描述 / 介绍',
    hint: `支持多行，最多 ${WORK_DESCRIPTION_MAX_LENGTH} 字`,
  },
];

const FIELD_ALIAS_ENTRIES: ReadonlyArray<readonly [QuickFillFieldKey, ReadonlyArray<string>]> = [
  ['title', ['书名', '标题', '作品名', '作品名称', '名称', 'title']],
  ['author', ['作者', '原作者', 'author']],
  ['group', ['汉化组', '汉化', '社团', '组', '翻译组', '社团/组', 'group']],
  ['contentType', ['作品类型', '类型', '分类', '内容类型', 'contentType', 'type']],
  ['lengthType', ['篇幅', '长短篇', '篇幅类型', 'lengthType', 'length']],
  ['serialStatus', ['连载态', '连载状态', '状态', '进度', '完结状态', 'serialStatus', 'status']],
  ['endingTagId', ['结局', '结局标签', 'ending', 'endingTag']],
  ['genreTagIds', ['标签', '题材', '题材标签', '作品标签', 'tag', 'tags', 'genre', 'genres']],
  ['description', ['简介', '描述', '作品简介', '内容简介', '介绍', 'description', 'desc']],
];

const CONTENT_TYPE_ALIAS_ENTRIES: ReadonlyArray<readonly [ContentType, ReadonlyArray<string>]> = [
  [ContentType.Manga, ['漫画', '漫', 'manga', 'comic']],
  [ContentType.Novel, ['小说', '文', '轻小说', 'novel']],
];

const LENGTH_TYPE_ALIAS_ENTRIES: ReadonlyArray<readonly [LengthType, ReadonlyArray<string>]> = [
  [LengthType.Short, ['短篇', '短', 'short']],
  [LengthType.Medium, ['中篇', '中', 'medium']],
  [LengthType.Long, ['长篇', '长', 'long']],
];

const SERIAL_STATUS_ALIAS_ENTRIES: ReadonlyArray<readonly [SerialStatus, ReadonlyArray<string>]> = [
  [SerialStatus.Serializing, ['连载中', '连载', '更新中', '连载态', 'serializing', 'ongoing']],
  [SerialStatus.Completed, ['已完结', '完结', '已完結', '完結', 'completed', 'finished']],
];

const WHITESPACE_RE = /\s+/g;
const LEADING_HASH_RE = /^#+/;
const LEADING_BULLET_RE = /^[-*•·]\s*/;
const LEADING_COLON_RE = /^[:：]\s*/;
const BOM_RE = /^\uFEFF/;
const CRLF_RE = /\r\n?/g;
const EXPLICIT_TAG_DELIMITER_RE = /[、,，/|;；]/;
const EXPLICIT_TAG_SPLIT_RE = /[、,，/|;；]+/;
const TRAILING_BLANK_LINE_RE = /\n+$/;
const MAX_KEY_LENGTH = 24;

const normalizeKeyToken = (raw: string): string =>
  raw.trim().replace(WHITESPACE_RE, '').toLowerCase();

const buildAliasLookup = <TValue extends string>(
  entries: ReadonlyArray<readonly [TValue, ReadonlyArray<string>]>,
): ReadonlyMap<string, TValue> => {
  const map = new Map<string, TValue>();
  for (const [target, aliases] of entries) {
    for (const alias of aliases) {
      map.set(normalizeKeyToken(alias), target);
    }
  }
  return map;
};

const FIELD_ALIAS_MAP = buildAliasLookup(FIELD_ALIAS_ENTRIES);
const CONTENT_TYPE_ALIAS_MAP = buildAliasLookup(CONTENT_TYPE_ALIAS_ENTRIES);
const LENGTH_TYPE_ALIAS_MAP = buildAliasLookup(LENGTH_TYPE_ALIAS_ENTRIES);
const SERIAL_STATUS_ALIAS_MAP = buildAliasLookup(SERIAL_STATUS_ALIAS_ENTRIES);

interface ParsedHeaderLine {
  rawKey: string;
  value: string;
  field: QuickFillFieldKey | undefined;
}

const findFirstHeaderSeparator = (text: string): number => {
  const limit = Math.min(text.length, MAX_KEY_LENGTH + 1);
  for (let index = 0; index < limit; index += 1) {
    const ch = text[index];
    if (ch === ':' || ch === '：' || ch === '\t') {
      return index;
    }
  }
  return -1;
};

const matchHeaderLine = (trimmedLine: string): ParsedHeaderLine | null => {
  const content = trimmedLine.replace(LEADING_BULLET_RE, '');
  if (content.startsWith('【')) {
    const closeIndex = content.indexOf('】');
    if (closeIndex > 1 && closeIndex <= MAX_KEY_LENGTH + 1) {
      const rawKey = content.slice(1, closeIndex).trim();
      if (rawKey.length > 0) {
        const value = content
          .slice(closeIndex + 1)
          .trimStart()
          .replace(LEADING_COLON_RE, '');
        return {
          rawKey,
          value,
          field: FIELD_ALIAS_MAP.get(normalizeKeyToken(rawKey)),
        };
      }
    }
  }

  const separatorIndex = findFirstHeaderSeparator(content);
  if (separatorIndex > 0) {
    const rawKey = content.slice(0, separatorIndex).trim();
    if (rawKey.length > 0 && rawKey.length <= MAX_KEY_LENGTH) {
      const value = content.slice(separatorIndex + 1).trimStart();
      return {
        rawKey,
        value,
        field: FIELD_ALIAS_MAP.get(normalizeKeyToken(rawKey)),
      };
    }
  }

  return null;
};

const truncatePreview = (text: string, maxLength = 24): string =>
  text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;

const splitTagTokens = (raw: string, knownTagNamesLower: ReadonlySet<string>): Array<string> => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return [];
  }

  const rawTokens = EXPLICIT_TAG_DELIMITER_RE.test(trimmed)
    ? trimmed.split(EXPLICIT_TAG_SPLIT_RE)
    : knownTagNamesLower.has(trimmed.replace(LEADING_HASH_RE, '').trim().toLowerCase())
      ? [trimmed]
      : trimmed.split(WHITESPACE_RE);

  const seen = new Set<string>();
  const result: Array<string> = [];
  for (const token of rawTokens) {
    const cleaned = token.trim().replace(LEADING_HASH_RE, '').trim();
    if (cleaned.length === 0) {
      continue;
    }
    const lower = cleaned.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      result.push(cleaned);
    }
  }
  return result;
};

const parseEnumField = <TValue extends ContentType | LengthType | SerialStatus>(params: {
  field: 'contentType' | 'lengthType' | 'serialStatus';
  rawValue: string;
  aliasMap: ReadonlyMap<string, TValue>;
  labels: Readonly<Record<TValue, string>>;
  buildParsedValue: (value: TValue) => QuickFillParsedValue;
}): QuickFillParsedEntry => {
  const { field, rawValue, aliasMap, labels, buildParsedValue } = params;
  const label = QUICK_FILL_FIELD_LABELS[field];
  const optionsText = Object.values(labels).join('、');
  const trimmed = rawValue.trim();

  if (trimmed.length === 0) {
    return {
      field,
      label,
      rawValue,
      status: 'error',
      displayValue: '（空）',
      error: `${label}不能为空，可选：${optionsText}`,
      warnings: [],
    };
  }

  const matched = aliasMap.get(normalizeKeyToken(trimmed));
  if (matched === undefined) {
    return {
      field,
      label,
      rawValue,
      status: 'error',
      displayValue: trimmed,
      error: `无法识别${label}「${trimmed}」，可选：${optionsText}`,
      warnings: [],
    };
  }

  return {
    field,
    label,
    rawValue,
    status: 'valid',
    parsedValue: buildParsedValue(matched),
    displayValue: labels[matched],
    warnings: [],
  };
};

const parseTextField = (params: {
  field: 'title' | 'author' | 'group' | 'description';
  rawValue: string;
  required: boolean;
  maxLength: number;
}): QuickFillParsedEntry | null => {
  const { field, rawValue, required, maxLength } = params;
  const label = QUICK_FILL_FIELD_LABELS[field];
  const normalized =
    field === 'description' ? rawValue.trim().replace(TRAILING_BLANK_LINE_RE, '') : rawValue.trim();

  if (normalized.length === 0) {
    if (!required) {
      return null;
    }
    return {
      field,
      label,
      rawValue,
      status: 'error',
      displayValue: '（空）',
      error: `${label}不能为空`,
      warnings: [],
    };
  }

  if (normalized.length > maxLength) {
    return {
      field,
      label,
      rawValue,
      status: 'error',
      displayValue: normalized,
      error: `${label}最多 ${maxLength} 个字符（当前 ${normalized.length} 字）`,
      warnings: [],
    };
  }

  return {
    field,
    label,
    rawValue,
    status: 'valid',
    parsedValue: { field, value: normalized },
    displayValue: normalized,
    warnings: [],
  };
};

export const buildWorkQuickFillExample = (tags: ReadonlyArray<AdminTagAllItem>): string => {
  const { genreTags, endingTags } = splitClassificationTags(tags);
  const exampleGenres = genreTags.slice(0, 2).map((tag) => tag.name);
  const exampleEnding = endingTags[0]?.name ?? 'HE';
  const genreText = exampleGenres.length > 0 ? exampleGenres.join('、') : '校园、日常';

  return [
    '书名：白夜回声',
    '作者：星野',
    '汉化组：白夜汉化组',
    '作品类型：漫画',
    '篇幅：长篇',
    '连载态：连载中',
    `结局标签：${exampleEnding}`,
    `题材标签：${genreText}`,
    '简介：一段关于海风、乐谱与夏末重逢的故事。',
    '两位少女在旧校舍音乐室相遇，逐渐走向彼此。',
  ].join('\n');
};

export const parseWorkQuickFillText = (
  rawText: string,
  options: ParseWorkQuickFillOptions,
): QuickFillParseResult => {
  const cleanedText = rawText.replace(BOM_RE, '').replace(CRLF_RE, '\n');
  if (cleanedText.trim().length === 0) {
    return { isEmpty: true, entries: [], warnings: [] };
  }

  const rawFieldMap = new Map<QuickFillFieldKey, string>();
  const globalWarnings: Array<string> = [];
  const lines = cleanedText.split('\n');
  let activeField: QuickFillFieldKey | null = null;
  let descriptionLines: Array<string> = [];

  const flushDescription = (): void => {
    if (activeField === 'description') {
      rawFieldMap.set('description', descriptionLines.join('\n'));
    }
  };

  for (let index = 0; index < lines.length; index += 1) {
    const lineNumber = index + 1;
    const line = lines[index] ?? '';
    const trimmed = line.trim();

    if (trimmed.length === 0) {
      if (activeField === 'description') {
        descriptionLines.push('');
      }
      continue;
    }

    const header = matchHeaderLine(trimmed);
    if (activeField === 'description' && header?.field === undefined) {
      descriptionLines.push(line.trimEnd());
      continue;
    }

    if (header?.field !== undefined) {
      flushDescription();
      const targetField = header.field;
      if (rawFieldMap.has(targetField)) {
        globalWarnings.push(
          `第 ${lineNumber} 行「${QUICK_FILL_FIELD_LABELS[targetField]}」重复出现，已采用后一次的值`,
        );
      }
      activeField = targetField;
      if (targetField === 'description') {
        descriptionLines = header.value.trim().length > 0 ? [header.value.trim()] : [];
        rawFieldMap.set('description', descriptionLines.join('\n'));
      } else {
        rawFieldMap.set(targetField, header.value);
      }
      continue;
    }

    activeField = null;
    if (header !== null) {
      globalWarnings.push(`第 ${lineNumber} 行未识别字段「${header.rawKey}」，已忽略`);
    } else {
      globalWarnings.push(`第 ${lineNumber} 行「${truncatePreview(trimmed)}」格式无法识别，已忽略`);
    }
  }

  flushDescription();

  const entryByField = new Map<QuickFillFieldKey, QuickFillParsedEntry>();

  const titleRaw = rawFieldMap.get('title');
  if (titleRaw !== undefined) {
    const entry = parseTextField({
      field: 'title',
      rawValue: titleRaw,
      required: true,
      maxLength: WORK_TITLE_MAX_LENGTH,
    });
    if (entry !== null) {
      entryByField.set('title', entry);
    }
  }

  const authorRaw = rawFieldMap.get('author');
  if (authorRaw !== undefined) {
    const entry = parseTextField({
      field: 'author',
      rawValue: authorRaw,
      required: true,
      maxLength: WORK_AUTHOR_MAX_LENGTH,
    });
    if (entry !== null) {
      entryByField.set('author', entry);
    }
  }

  const groupRaw = rawFieldMap.get('group');
  if (groupRaw !== undefined) {
    const entry = parseTextField({
      field: 'group',
      rawValue: groupRaw,
      required: false,
      maxLength: WORK_GROUP_MAX_LENGTH,
    });
    if (entry !== null) {
      entryByField.set('group', entry);
    }
  }

  const descriptionRaw = rawFieldMap.get('description');
  if (descriptionRaw !== undefined) {
    const entry = parseTextField({
      field: 'description',
      rawValue: descriptionRaw,
      required: false,
      maxLength: WORK_DESCRIPTION_MAX_LENGTH,
    });
    if (entry !== null) {
      entryByField.set('description', entry);
    }
  }

  const contentTypeRaw = rawFieldMap.get('contentType');
  if (contentTypeRaw !== undefined) {
    entryByField.set(
      'contentType',
      parseEnumField({
        field: 'contentType',
        rawValue: contentTypeRaw,
        aliasMap: CONTENT_TYPE_ALIAS_MAP,
        labels: CONTENT_TYPE_LABELS,
        buildParsedValue: (value) => ({ field: 'contentType', value }),
      }),
    );
  }

  const lengthTypeRaw = rawFieldMap.get('lengthType');
  if (lengthTypeRaw !== undefined) {
    entryByField.set(
      'lengthType',
      parseEnumField({
        field: 'lengthType',
        rawValue: lengthTypeRaw,
        aliasMap: LENGTH_TYPE_ALIAS_MAP,
        labels: LENGTH_TYPE_LABELS,
        buildParsedValue: (value) => ({ field: 'lengthType', value }),
      }),
    );
  }

  const serialStatusRaw = rawFieldMap.get('serialStatus');
  if (serialStatusRaw !== undefined) {
    entryByField.set(
      'serialStatus',
      parseEnumField({
        field: 'serialStatus',
        rawValue: serialStatusRaw,
        aliasMap: SERIAL_STATUS_ALIAS_MAP,
        labels: SERIAL_STATUS_LABELS,
        buildParsedValue: (value) => ({ field: 'serialStatus', value }),
      }),
    );
  }

  parseTagFields(rawFieldMap, options, entryByField);

  const orderedEntries: Array<QuickFillParsedEntry> = [];
  for (const field of FIELD_ORDER) {
    const entry = entryByField.get(field);
    if (entry !== undefined) {
      orderedEntries.push(entry);
    }
  }

  return {
    isEmpty: false,
    entries: orderedEntries,
    warnings: globalWarnings,
  };
};

const parseTagFields = (
  rawFieldMap: ReadonlyMap<QuickFillFieldKey, string>,
  options: ParseWorkQuickFillOptions,
  entryByField: Map<QuickFillFieldKey, QuickFillParsedEntry>,
): void => {
  const endingRaw = rawFieldMap.get('endingTagId');
  const genreRaw = rawFieldMap.get('genreTagIds');
  const hasEndingInput = endingRaw !== undefined && endingRaw.trim().length > 0;
  const hasGenreInput = genreRaw !== undefined && genreRaw.trim().length > 0;

  if (!hasEndingInput && !hasGenreInput) {
    return;
  }

  if (options.tagsError || !options.tagsReady) {
    const message = options.tagsError
      ? '标签列表加载失败，暂无法匹配标签'
      : '标签列表加载中，请稍候再试';
    if (hasEndingInput) {
      entryByField.set('endingTagId', {
        field: 'endingTagId',
        label: QUICK_FILL_FIELD_LABELS.endingTagId,
        rawValue: endingRaw,
        status: 'error',
        displayValue: endingRaw.trim(),
        error: message,
        warnings: [],
      });
    }
    if (hasGenreInput) {
      entryByField.set('genreTagIds', {
        field: 'genreTagIds',
        label: QUICK_FILL_FIELD_LABELS.genreTagIds,
        rawValue: genreRaw,
        status: 'error',
        displayValue: genreRaw.trim(),
        error: message,
        warnings: [],
      });
    }
    return;
  }

  const { genreTags, endingTags } = splitClassificationTags(options.tags);
  const genreByName = new Map<string, AdminTagAllItem>();
  const endingByName = new Map<string, AdminTagAllItem>();
  const knownNamesLower = new Set<string>();

  for (const tag of genreTags) {
    const lower = tag.name.trim().toLowerCase();
    genreByName.set(lower, tag);
    knownNamesLower.add(lower);
  }
  for (const tag of endingTags) {
    const lower = tag.name.trim().toLowerCase();
    endingByName.set(lower, tag);
    knownNamesLower.add(lower);
  }

  let explicitEndingTag: AdminTagAllItem | null = null;
  if (hasEndingInput) {
    const tokens = splitTagTokens(endingRaw, knownNamesLower);
    if (tokens.length > 1) {
      entryByField.set('endingTagId', {
        field: 'endingTagId',
        label: QUICK_FILL_FIELD_LABELS.endingTagId,
        rawValue: endingRaw,
        status: 'error',
        displayValue: tokens.join('、'),
        error: `结局标签仅支持单选，检测到多个值：${tokens.join('、')}`,
        warnings: [],
      });
    } else if (tokens.length === 1) {
      const token = tokens[0] ?? '';
      const lower = token.toLowerCase();
      const matchedEnding = endingByName.get(lower);
      if (matchedEnding !== undefined) {
        explicitEndingTag = matchedEnding;
        entryByField.set('endingTagId', {
          field: 'endingTagId',
          label: QUICK_FILL_FIELD_LABELS.endingTagId,
          rawValue: endingRaw,
          status: 'valid',
          parsedValue: { field: 'endingTagId', value: matchedEnding.id },
          displayValue: matchedEnding.name,
          warnings: [],
        });
      } else if (genreByName.has(lower)) {
        entryByField.set('endingTagId', {
          field: 'endingTagId',
          label: QUICK_FILL_FIELD_LABELS.endingTagId,
          rawValue: endingRaw,
          status: 'error',
          displayValue: token,
          error: `「${token}」属于题材标签，请填写在「题材标签」中`,
          warnings: [],
        });
      } else {
        entryByField.set('endingTagId', {
          field: 'endingTagId',
          label: QUICK_FILL_FIELD_LABELS.endingTagId,
          rawValue: endingRaw,
          status: 'error',
          displayValue: token,
          error: `未找到结局标签「${token}」，请先在标签管理中创建或检查名称`,
          warnings: [],
        });
      }
    }
  }

  if (!hasGenreInput) {
    return;
  }

  const tokens = splitTagTokens(genreRaw, knownNamesLower);
  const matchedGenres: Array<AdminTagAllItem> = [];
  const matchedEndings: Array<AdminTagAllItem> = [];
  const unmatchedNames: Array<string> = [];
  const genreWarnings: Array<string> = [];

  for (const token of tokens) {
    const lower = token.toLowerCase();
    const genreTag = genreByName.get(lower);
    if (genreTag !== undefined) {
      matchedGenres.push(genreTag);
      continue;
    }
    const endingTag = endingByName.get(lower);
    if (endingTag !== undefined) {
      matchedEndings.push(endingTag);
      continue;
    }
    unmatchedNames.push(token);
  }

  let resolvedEndingCount = explicitEndingTag !== null ? 1 : 0;
  if (matchedEndings.length > 0) {
    if (!hasEndingInput) {
      if (matchedEndings.length === 1) {
        const autoEnding = matchedEndings[0];
        if (autoEnding !== undefined) {
          resolvedEndingCount = 1;
          entryByField.set('endingTagId', {
            field: 'endingTagId',
            label: QUICK_FILL_FIELD_LABELS.endingTagId,
            rawValue: autoEnding.name,
            status: 'valid',
            parsedValue: { field: 'endingTagId', value: autoEnding.id },
            displayValue: autoEnding.name,
            warnings: [`已从标签行自动识别结局标签「${autoEnding.name}」`],
          });
        }
      } else {
        const names = matchedEndings.map((tag) => tag.name).join('、');
        entryByField.set('endingTagId', {
          field: 'endingTagId',
          label: QUICK_FILL_FIELD_LABELS.endingTagId,
          rawValue: names,
          status: 'error',
          displayValue: names,
          error: `结局标签仅支持单选，检测到多个结局标签：${names}`,
          warnings: [],
        });
      }
    } else {
      const conflictingEndings = matchedEndings.filter(
        (tag) => explicitEndingTag === null || tag.id !== explicitEndingTag.id,
      );
      if (conflictingEndings.length > 0) {
        genreWarnings.push(
          `标签行包含与已选结局冲突的结局标签：${conflictingEndings.map((tag) => tag.name).join('、')}，已忽略`,
        );
      }
    }
  }

  if (matchedGenres.length + resolvedEndingCount > WORK_TAG_MAX_COUNT) {
    entryByField.set('genreTagIds', {
      field: 'genreTagIds',
      label: QUICK_FILL_FIELD_LABELS.genreTagIds,
      rawValue: genreRaw,
      status: 'error',
      displayValue: matchedGenres.map((tag) => tag.name).join('、'),
      error: `标签总数最多选择 ${WORK_TAG_MAX_COUNT} 个`,
      warnings: genreWarnings,
    });
    return;
  }

  if (matchedGenres.length > 0) {
    if (unmatchedNames.length > 0) {
      genreWarnings.push(`以下标签未在后台找到，已忽略：${unmatchedNames.join('、')}`);
    }
    entryByField.set('genreTagIds', {
      field: 'genreTagIds',
      label: QUICK_FILL_FIELD_LABELS.genreTagIds,
      rawValue: genreRaw,
      status: 'valid',
      parsedValue: {
        field: 'genreTagIds',
        value: matchedGenres.map((tag) => tag.id),
      },
      displayValue: matchedGenres.map((tag) => tag.name).join('、'),
      warnings: genreWarnings,
    });
    return;
  }

  if (unmatchedNames.length > 0) {
    entryByField.set('genreTagIds', {
      field: 'genreTagIds',
      label: QUICK_FILL_FIELD_LABELS.genreTagIds,
      rawValue: genreRaw,
      status: 'error',
      displayValue: unmatchedNames.join('、'),
      error: `未匹配到已有题材标签：${unmatchedNames.join('、')}`,
      warnings: genreWarnings,
    });
  }
};

const areIdArraysEqual = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): boolean => {
  if (a.length !== b.length) {
    return false;
  }
  const sortedA = a.toSorted((left, right) => left - right);
  const sortedB = b.toSorted((left, right) => left - right);
  return sortedA.every((value, index) => value === sortedB[index]);
};

const isParsedValueSameAsCurrent = (
  parsed: QuickFillParsedValue,
  currentValues: WorkFormValues,
): boolean => {
  switch (parsed.field) {
    case 'title':
      return currentValues.title === parsed.value;
    case 'author':
      return currentValues.author === parsed.value;
    case 'group':
      return currentValues.group === parsed.value;
    case 'contentType':
      return currentValues.contentType === parsed.value;
    case 'lengthType':
      return currentValues.lengthType === parsed.value;
    case 'serialStatus':
      return currentValues.serialStatus === parsed.value;
    case 'description':
      return currentValues.description === parsed.value;
    case 'endingTagId':
      return currentValues.endingTagId === parsed.value;
    case 'genreTagIds':
      return areIdArraysEqual(currentValues.genreTagIds, parsed.value);
    default:
      return false;
  }
};

const isFieldManuallyModified = (
  field: QuickFillFieldKey,
  currentValues: WorkFormValues,
  manuallyEditedFields: ReadonlySet<QuickFillFieldKey>,
): boolean => {
  switch (field) {
    case 'contentType':
    case 'lengthType':
    case 'serialStatus':
      return (
        manuallyEditedFields.has(field) ||
        currentValues[field] !== DEFAULT_CREATE_WORK_VALUES[field]
      );
    case 'title':
    case 'author':
    case 'group':
    case 'description':
      return manuallyEditedFields.has(field) && currentValues[field].trim().length > 0;
    case 'endingTagId':
      return manuallyEditedFields.has('endingTagId') && currentValues.endingTagId !== null;
    case 'genreTagIds':
      return manuallyEditedFields.has('genreTagIds') && currentValues.genreTagIds.length > 0;
    default:
      return false;
  }
};

const formatCurrentFieldValue = (
  field: QuickFillFieldKey,
  values: WorkFormValues,
  tagsById: ReadonlyMap<number, AdminTagAllItem>,
): string => {
  switch (field) {
    case 'title':
      return values.title.trim() || '（空）';
    case 'author':
      return values.author.trim() || '（空）';
    case 'group':
      return values.group.trim() || '（空）';
    case 'description':
      return values.description.trim() || '（空）';
    case 'contentType':
      return CONTENT_TYPE_LABELS[values.contentType];
    case 'lengthType':
      return LENGTH_TYPE_LABELS[values.lengthType];
    case 'serialStatus':
      return SERIAL_STATUS_LABELS[values.serialStatus];
    case 'endingTagId':
      return values.endingTagId !== null
        ? (tagsById.get(values.endingTagId)?.name ?? `#${values.endingTagId}`)
        : '（未设定）';
    case 'genreTagIds':
      return values.genreTagIds.length > 0
        ? values.genreTagIds.map((id) => tagsById.get(id)?.name ?? `#${id}`).join('、')
        : '（未设定）';
    default:
      return '（空）';
  }
};

const assignPatchValue = (patch: QuickFillPatch, parsed: QuickFillParsedValue): void => {
  switch (parsed.field) {
    case 'title':
      patch.title = parsed.value;
      return;
    case 'author':
      patch.author = parsed.value;
      return;
    case 'group':
      patch.group = parsed.value;
      return;
    case 'contentType':
      patch.contentType = parsed.value;
      return;
    case 'lengthType':
      patch.lengthType = parsed.value;
      return;
    case 'serialStatus':
      patch.serialStatus = parsed.value;
      return;
    case 'description':
      patch.description = parsed.value;
      return;
    case 'endingTagId':
      patch.endingTagId = parsed.value;
      return;
    case 'genreTagIds':
      patch.genreTagIds = parsed.value;
      return;
  }
};

export const planWorkQuickFillApply = (params: {
  parseResult: QuickFillParseResult;
  currentValues: WorkFormValues;
  manuallyEditedFields: ReadonlySet<QuickFillFieldKey>;
  conflictPolicy: QuickFillConflictPolicy;
  tags: ReadonlyArray<AdminTagAllItem>;
}): QuickFillApplyPlan => {
  const { parseResult, currentValues, manuallyEditedFields, conflictPolicy, tags } = params;
  const tagsById = new Map<number, AdminTagAllItem>();
  for (const tag of tags) {
    tagsById.set(tag.id, tag);
  }

  const items: Array<QuickFillPlannedEntry> = [];
  const patch: QuickFillPatch = {};
  let appliedCount = 0;
  let conflictCount = 0;
  let skippedCount = 0;
  let unchangedCount = 0;
  let errorCount = 0;

  for (const entry of parseResult.entries) {
    if (entry.status === 'error' || entry.parsedValue === undefined) {
      errorCount += 1;
      items.push({
        entry,
        action: 'error',
        hasConflict: false,
        currentDisplayValue: null,
      });
      continue;
    }

    if (isParsedValueSameAsCurrent(entry.parsedValue, currentValues)) {
      unchangedCount += 1;
      items.push({
        entry,
        action: 'unchanged',
        hasConflict: false,
        currentDisplayValue: formatCurrentFieldValue(entry.field, currentValues, tagsById),
      });
      continue;
    }

    const hasConflict = isFieldManuallyModified(entry.field, currentValues, manuallyEditedFields);
    if (hasConflict) {
      conflictCount += 1;
      const currentDisplayValue = formatCurrentFieldValue(entry.field, currentValues, tagsById);
      if (conflictPolicy === 'overwrite') {
        appliedCount += 1;
        assignPatchValue(patch, entry.parsedValue);
        items.push({
          entry,
          action: 'overwrite',
          hasConflict: true,
          currentDisplayValue,
        });
      } else {
        skippedCount += 1;
        items.push({
          entry,
          action: 'skip',
          hasConflict: true,
          currentDisplayValue,
        });
      }
      continue;
    }

    appliedCount += 1;
    assignPatchValue(patch, entry.parsedValue);
    items.push({
      entry,
      action: 'fill',
      hasConflict: false,
      currentDisplayValue: null,
    });
  }

  return {
    items,
    patch,
    appliedCount,
    conflictCount,
    skippedCount,
    unchangedCount,
    errorCount,
  };
};
