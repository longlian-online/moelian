const ZH_COLLATOR = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'variant' });

const CHINESE_DIGITS: ReadonlyMap<string, number> = new Map([
  ['零', 0],
  ['〇', 0],
  ['○', 0],
  ['一', 1],
  ['二', 2],
  ['两', 2],
  ['兩', 2],
  ['三', 3],
  ['四', 4],
  ['五', 5],
  ['六', 6],
  ['七', 7],
  ['八', 8],
  ['九', 9],
]);

const CHINESE_SUB_UNITS: ReadonlyMap<string, number> = new Map([
  ['十', 10],
  ['百', 100],
  ['千', 1000],
]);

const CHINESE_WAN_CHARS: ReadonlySet<string> = new Set(['万', '萬']);

const SECTION_RANK = {
  PROLOGUE: 0,
  MAIN: 1,
  EPILOGUE: 2,
  BACK_MATTER: 3,
  EXTRA: 4,
} as const;

const VOLUME_SUB_RANK = {
  PROLOGUE: 0,
  MAIN: 1,
  EPILOGUE: 2,
  AFTERWORD: 3,
  APPENDIX: 4,
  EXTRA: 5,
} as const;

const WORD_PART_ORDER = {
  NONE: 0,
  FIRST: 1,
  SECOND: 2,
  THIRD: 3,
} as const;

export const CHINESE_NUMERAL_CLASS = [
  ...CHINESE_DIGITS.keys(),
  ...CHINESE_SUB_UNITS.keys(),
  ...CHINESE_WAN_CHARS,
].join('');

export const VOLUME_UNIT_CLASS = '卷册冊部季';
export const CHAPTER_UNIT_CLASS = '话話章回集节節篇幕';

const PROLOGUE_TERMS = ['序章', '楔子', '引子', '前言', '序言'] as const;
const EPILOGUE_TERMS = [
  '终章',
  '終章',
  '尾声',
  '尾聲',
  '完结篇',
  '完結篇',
  '最终章',
  '最終章',
] as const;
const AFTERWORD_TERMS = ['后记', '後記', '作者的话', '作者的話'] as const;
const APPENDIX_TERMS = ['附录', '附錄'] as const;
const EXTRA_CJK_TERMS = ['番外篇', '番外', '特典', '特别篇', '特別篇'] as const;
const EXTRA_ASCII_TERMS = ['sp', 'ex', 'extra', 'omake'] as const;

export const CJK_SECTION_MARKER_TERMS: ReadonlyArray<string> = [
  ...PROLOGUE_TERMS,
  ...EPILOGUE_TERMS,
  ...AFTERWORD_TERMS,
  ...APPENDIX_TERMS,
  ...EXTRA_CJK_TERMS,
  ...EXTRA_ASCII_TERMS,
];

export const CJK_PART_WORD_SOURCE = '前篇|上篇|[上前]|中篇|中|后篇|後篇|下篇|[下后後]';
export const CJK_BACK_MATTER_SUFFIX_SOURCE = '后记|後記|附录|附錄';
export const HYPHEN_NUMBER_SOURCE = '(?<![\\d.])(?<!\\d-)\\d+-\\d+(?![\\d-])';

const NATURAL_TOKEN_PATTERN = new RegExp(
  `(\\d+(?:\\.\\d+)?)|第([${CHINESE_NUMERAL_CLASS}]+)|([${CHINESE_NUMERAL_CLASS}]+)(?=[${VOLUME_UNIT_CLASS}${CHAPTER_UNIT_CLASS}期其])`,
  'g',
);

const VOLUME_PATTERN = new RegExp(
  `(?:第\\s*)?(\\d+|[${CHINESE_NUMERAL_CLASS}]+)\\s*[${VOLUME_UNIT_CLASS}]`,
);

const EXPLICIT_HYPHEN_CHAPTER_PATTERN = new RegExp(
  `(?:第\\s*)?(?<![\\d.])(?<!\\d-)(\\d+)-(\\d+)\\s*[${CHAPTER_UNIT_CLASS}]`,
);

const EXPLICIT_CHAPTER_PATTERN = new RegExp(
  `(?:第\\s*)?(\\d+(?:\\.\\d+)?|[${CHINESE_NUMERAL_CLASS}]+)\\s*[${CHAPTER_UNIT_CLASS}]`,
);

export const TRAILING_HYPHEN_CHAPTER_PATTERN = /(?<![\d.])(?<!\d-)(\d+)-(\d+)\s*$/;
export const TRAILING_STANDALONE_NUMBER_PATTERN = /(?<![\d.])(?<!\d-)(\d+(?:\.\d+)?)\s*$/;

const PART_QI_PATTERN = new RegExp(`其\\s*(\\d+|[${CHINESE_NUMERAL_CLASS}]+)`);
const PART_BRACKET_NUMBER_PATTERN = /[（(]\s*(\d+)\s*[)）]\s*$/;
const PART_BRACKET_WORD_PATTERN =
  /[（(]\s*(?:(前篇|上篇|[上前])|(中篇|中)|(后篇|後篇|下篇|[下后後]))\s*[)）]/;
const PART_TRAILING_WORD_PATTERN = new RegExp(
  `(?:^|[\\s${CHAPTER_UNIT_CLASS}\\d])(?:(前篇|上篇|[上前])|(中篇|中)|(后篇|後篇|下篇|[下后後]))\\s*$`,
);

const PROLOGUE_PATTERN = new RegExp(PROLOGUE_TERMS.join('|'));
const EPILOGUE_PATTERN = new RegExp(EPILOGUE_TERMS.join('|'));
const AFTERWORD_PATTERN = new RegExp(AFTERWORD_TERMS.join('|'));
const APPENDIX_PATTERN = new RegExp(APPENDIX_TERMS.join('|'));
const EXTRA_CJK_PATTERN = new RegExp(EXTRA_CJK_TERMS.join('|'));
const EXTRA_ASCII_PATTERN = new RegExp(
  `(?:^|[^a-z])(?:${EXTRA_ASCII_TERMS.join('|')})(?=$|[^a-z])`,
  'i',
);
const VOLUME_PROLOGUE_PATTERN = /序章|序言|序\s*$/;
const ARABIC_NUMBER_PATTERN = /^\d+(?:\.\d+)?$/;
const DIGIT_PATTERN = /\d/;

type NaturalToken =
  | { readonly type: 'num'; readonly value: number }
  | { readonly type: 'text'; readonly value: string };

export interface ChapterSortKey {
  readonly sectionRank: number;
  readonly volume: number | null;
  readonly volumeSubRank: number;
  readonly chapter: number | null;
  readonly part: number;
  readonly normalized: string;
}

const parseUnderWan = (chars: ReadonlyArray<string>): number | null => {
  let total = 0;
  let currentDigit: number | null = null;
  let lastUnit = Number.POSITIVE_INFINITY;
  let pendingZero = false;
  let hasAnyUnit = false;

  for (const ch of chars) {
    const digit = CHINESE_DIGITS.get(ch);
    if (digit !== undefined) {
      if (digit === 0) {
        if (!hasAnyUnit || lastUnit <= 10 || currentDigit !== null || pendingZero) {
          return null;
        }
        pendingZero = true;
      } else {
        if (currentDigit !== null) {
          return null;
        }
        currentDigit = digit;
      }
      continue;
    }

    const unit = CHINESE_SUB_UNITS.get(ch);
    if (unit === undefined || unit >= lastUnit) {
      return null;
    }
    if (currentDigit === null) {
      if (unit !== 10 || hasAnyUnit || pendingZero) {
        return null;
      }
      currentDigit = 1;
    }
    total += currentDigit * unit;
    currentDigit = null;
    lastUnit = unit;
    pendingZero = false;
    hasAnyUnit = true;
  }

  if (!hasAnyUnit || (pendingZero && currentDigit === null)) {
    return null;
  }
  if (currentDigit !== null) {
    total += !pendingZero && lastUnit >= 100 ? currentDigit * (lastUnit / 10) : currentDigit;
  }
  return total;
};

export const parseChineseNumeral = (input: string): number | null => {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    return null;
  }

  const chars: Array<string> = [];
  for (const ch of trimmed) {
    chars.push(ch);
  }
  let wanIndex = -1;
  let hasSubUnit = false;

  for (let index = 0; index < chars.length; index += 1) {
    const ch = chars[index];
    if (ch === undefined) {
      return null;
    }
    if (CHINESE_WAN_CHARS.has(ch)) {
      if (wanIndex !== -1) {
        return null;
      }
      wanIndex = index;
    } else if (CHINESE_SUB_UNITS.has(ch)) {
      hasSubUnit = true;
    } else if (!CHINESE_DIGITS.has(ch)) {
      return null;
    }
  }

  if (wanIndex === -1) {
    if (!hasSubUnit) {
      let value = 0;
      for (const ch of chars) {
        const digit = CHINESE_DIGITS.get(ch);
        if (digit === undefined) {
          return null;
        }
        value = value * 10 + digit;
      }
      return value;
    }
    return parseUnderWan(chars);
  }

  const highChars = chars.slice(0, wanIndex);
  const lowChars = chars.slice(wanIndex + 1);
  if (highChars.length === 0) {
    return null;
  }

  let highValue: number | null;
  if (highChars.length === 1) {
    const firstHigh = highChars[0];
    const singleDigit = firstHigh !== undefined ? CHINESE_DIGITS.get(firstHigh) : undefined;
    highValue =
      singleDigit !== undefined && singleDigit > 0 ? singleDigit : parseUnderWan(highChars);
  } else {
    highValue = parseUnderWan(highChars);
  }
  if (highValue === null || highValue <= 0) {
    return null;
  }

  if (lowChars.length === 0) {
    return highValue * 10_000;
  }

  const firstLow = lowChars[0];
  const firstLowDigit = firstLow !== undefined ? CHINESE_DIGITS.get(firstLow) : undefined;
  if (firstLowDigit === 0) {
    const afterZero = lowChars.slice(1);
    if (afterZero.length === 0) {
      return null;
    }
    const nextChar = afterZero[0];
    const nextDigit = nextChar !== undefined ? CHINESE_DIGITS.get(nextChar) : undefined;
    if (nextDigit === 0) {
      return null;
    }
    if (afterZero.length === 1 && nextDigit !== undefined) {
      return highValue * 10_000 + nextDigit;
    }
    const lowValue = parseUnderWan(afterZero);
    return lowValue === null ? null : highValue * 10_000 + lowValue;
  }

  if (lowChars.length === 1 && firstLowDigit !== undefined) {
    return highValue * 10_000 + firstLowDigit * 1000;
  }
  const lowValue = parseUnderWan(lowChars);
  return lowValue === null ? null : highValue * 10_000 + lowValue;
};

const parseFlexibleNumber = (token: string): number | null => {
  if (ARABIC_NUMBER_PATTERN.test(token)) {
    const parsed = Number(token);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return parseChineseNumeral(token);
};

const pushTextToken = (tokens: Array<NaturalToken>, value: string): void => {
  if (value.length === 0) {
    return;
  }
  const prev = tokens.at(-1);
  if (prev?.type === 'text') {
    tokens[tokens.length - 1] = { type: 'text', value: `${prev.value}${value}` };
    return;
  }
  tokens.push({ type: 'text', value });
};

const tokenizeSegment = (segment: string): ReadonlyArray<NaturalToken> => {
  const tokens: Array<NaturalToken> = [];
  let cursor = 0;

  for (const match of segment.matchAll(NATURAL_TOKEN_PATTERN)) {
    const matchIndex = match.index;
    const fullMatch = match[0];
    if (matchIndex > cursor) {
      pushTextToken(tokens, segment.slice(cursor, matchIndex));
    }

    const arabic = match[1];
    const diChinese = match[2];
    const unitChinese = match[3];

    if (arabic !== undefined) {
      tokens.push({ type: 'num', value: Number(arabic) });
    } else if (diChinese !== undefined) {
      const parsed = parseChineseNumeral(diChinese);
      if (parsed !== null) {
        pushTextToken(tokens, '第');
        tokens.push({ type: 'num', value: parsed });
      } else {
        pushTextToken(tokens, fullMatch);
      }
    } else if (unitChinese !== undefined) {
      const parsed = parseChineseNumeral(unitChinese);
      if (parsed !== null) {
        tokens.push({ type: 'num', value: parsed });
      } else {
        pushTextToken(tokens, fullMatch);
      }
    }

    cursor = matchIndex + fullMatch.length;
  }

  if (cursor < segment.length) {
    pushTextToken(tokens, segment.slice(cursor));
  }
  return tokens;
};

const compareTokenArrays = (
  aTokens: ReadonlyArray<NaturalToken>,
  bTokens: ReadonlyArray<NaturalToken>,
): number => {
  const limit = Math.min(aTokens.length, bTokens.length);
  for (let index = 0; index < limit; index += 1) {
    const tokenA = aTokens[index];
    const tokenB = bTokens[index];
    if (tokenA === undefined || tokenB === undefined) {
      break;
    }
    if (tokenA.type !== tokenB.type) {
      return tokenA.type === 'num' ? -1 : 1;
    }
    if (tokenA.type === 'num' && tokenB.type === 'num') {
      if (tokenA.value !== tokenB.value) {
        return tokenA.value < tokenB.value ? -1 : 1;
      }
    } else if (tokenA.type === 'text' && tokenB.type === 'text') {
      const cmp = ZH_COLLATOR.compare(tokenA.value, tokenB.value);
      if (cmp !== 0) {
        return cmp;
      }
    }
  }
  return aTokens.length - bTokens.length;
};

export const compareCjkNatural = (a: string, b: string): number => {
  const normA = a.normalize('NFC').replaceAll('\\', '/');
  const normB = b.normalize('NFC').replaceAll('\\', '/');

  const segmentsA = normA.split('/');
  const segmentsB = normB.split('/');
  const minSegments = Math.min(segmentsA.length, segmentsB.length);

  for (let index = 0; index < minSegments; index += 1) {
    const segA = segmentsA[index];
    const segB = segmentsB[index];
    if (segA === undefined || segB === undefined) {
      break;
    }
    const cmp = compareTokenArrays(tokenizeSegment(segA), tokenizeSegment(segB));
    if (cmp !== 0) {
      return cmp;
    }
  }

  if (segmentsA.length !== segmentsB.length) {
    return segmentsA.length - segmentsB.length;
  }
  const collatorTie = ZH_COLLATOR.compare(normA, normB);
  if (collatorTie !== 0) {
    return collatorTie;
  }
  if (normA !== normB) {
    return normA < normB ? -1 : 1;
  }
  return a === b ? 0 : a < b ? -1 : 1;
};

const matchesExtra = (text: string): boolean =>
  EXTRA_CJK_PATTERN.test(text) || EXTRA_ASCII_PATTERN.test(text);

const resolveSectionRank = (text: string): number => {
  if (matchesExtra(text)) {
    return SECTION_RANK.EXTRA;
  }
  if (AFTERWORD_PATTERN.test(text) || APPENDIX_PATTERN.test(text)) {
    return SECTION_RANK.BACK_MATTER;
  }
  if (EPILOGUE_PATTERN.test(text)) {
    return SECTION_RANK.EPILOGUE;
  }
  if (PROLOGUE_PATTERN.test(text)) {
    return SECTION_RANK.PROLOGUE;
  }
  return SECTION_RANK.MAIN;
};

const resolveVolumeSubRank = (afterVolume: string): number => {
  if (matchesExtra(afterVolume)) {
    return VOLUME_SUB_RANK.EXTRA;
  }
  if (APPENDIX_PATTERN.test(afterVolume)) {
    return VOLUME_SUB_RANK.APPENDIX;
  }
  if (AFTERWORD_PATTERN.test(afterVolume)) {
    return VOLUME_SUB_RANK.AFTERWORD;
  }
  if (EPILOGUE_PATTERN.test(afterVolume)) {
    return VOLUME_SUB_RANK.EPILOGUE;
  }
  if (VOLUME_PROLOGUE_PATTERN.test(afterVolume)) {
    return VOLUME_SUB_RANK.PROLOGUE;
  }
  return VOLUME_SUB_RANK.MAIN;
};

const resolveWordPart = (
  firstGroup: string | undefined,
  secondGroup: string | undefined,
  thirdGroup: string | undefined,
): number => {
  if (firstGroup !== undefined) {
    return WORD_PART_ORDER.FIRST;
  }
  if (secondGroup !== undefined) {
    return WORD_PART_ORDER.SECOND;
  }
  if (thirdGroup !== undefined) {
    return WORD_PART_ORDER.THIRD;
  }
  return WORD_PART_ORDER.NONE;
};

const parsePartMarker = (text: string): { readonly part: number; readonly stripped: string } => {
  const qiMatch = PART_QI_PATTERN.exec(text);
  if (qiMatch?.[1] !== undefined) {
    const parsed = parseFlexibleNumber(qiMatch[1]);
    if (parsed !== null) {
      return {
        part: parsed,
        stripped: `${text.slice(0, qiMatch.index)}${text.slice(qiMatch.index + qiMatch[0].length)}`,
      };
    }
  }

  const bracketNumber = PART_BRACKET_NUMBER_PATTERN.exec(text);
  if (bracketNumber?.[1] !== undefined) {
    return {
      part: Number(bracketNumber[1]),
      stripped: text.slice(0, bracketNumber.index),
    };
  }

  const bracketWord = PART_BRACKET_WORD_PATTERN.exec(text);
  if (bracketWord !== null) {
    return {
      part: resolveWordPart(bracketWord[1], bracketWord[2], bracketWord[3]),
      stripped: `${text.slice(0, bracketWord.index)}${text.slice(bracketWord.index + bracketWord[0].length)}`,
    };
  }

  const trailingWord = PART_TRAILING_WORD_PATTERN.exec(text);
  if (trailingWord !== null) {
    const matchedWord = trailingWord[1] ?? trailingWord[2] ?? trailingWord[3] ?? '';
    return {
      part: resolveWordPart(trailingWord[1], trailingWord[2], trailingWord[3]),
      stripped: text.slice(0, trailingWord.index + trailingWord[0].length - matchedWord.length),
    };
  }

  return { part: WORD_PART_ORDER.NONE, stripped: text };
};

export const parseChapterSortKey = (rawTitle: string): ChapterSortKey => {
  const normalized = rawTitle.normalize('NFC').trim();

  let volume: number | null = null;
  let volumeStart = -1;
  let volumeEnd = -1;

  const volumeMatch = VOLUME_PATTERN.exec(normalized);
  if (volumeMatch?.[1] !== undefined) {
    const parsedVol = parseFlexibleNumber(volumeMatch[1]);
    if (parsedVol !== null) {
      volume = parsedVol;
      volumeStart = volumeMatch.index;
      volumeEnd = volumeMatch.index + volumeMatch[0].length;
    }
  }

  const beforeVolume = volumeStart >= 0 ? normalized.slice(0, volumeStart) : normalized;
  const afterVolume = volumeEnd >= 0 ? normalized.slice(volumeEnd) : '';

  const sectionRank = resolveSectionRank(beforeVolume);
  const volumeSubRank =
    volume !== null && sectionRank === SECTION_RANK.MAIN
      ? resolveVolumeSubRank(afterVolume)
      : VOLUME_SUB_RANK.MAIN;

  const explicitTarget = volume !== null ? `${afterVolume} ${beforeVolume}` : normalized;
  const fallbackTarget = volume !== null ? afterVolume : normalized;

  let chapter: number | null = null;
  let part: number = WORD_PART_ORDER.NONE;

  const explicitHyphen = EXPLICIT_HYPHEN_CHAPTER_PATTERN.exec(explicitTarget);
  const explicitChapter = EXPLICIT_CHAPTER_PATTERN.exec(explicitTarget);

  if (explicitHyphen?.[1] !== undefined && explicitHyphen[2] !== undefined) {
    chapter = Number(explicitHyphen[1]);
    part = Number(explicitHyphen[2]);
  } else if (explicitChapter?.[1] !== undefined) {
    chapter = parseFlexibleNumber(explicitChapter[1]);
    part = parsePartMarker(explicitTarget).part;
  } else if (fallbackTarget.trim().length > 0) {
    const trailingHyphen = TRAILING_HYPHEN_CHAPTER_PATTERN.exec(fallbackTarget);
    if (trailingHyphen?.[1] !== undefined && trailingHyphen[2] !== undefined) {
      chapter = Number(trailingHyphen[1]);
      part = Number(trailingHyphen[2]);
    } else {
      const partInfo = parsePartMarker(fallbackTarget);
      part = partInfo.part;

      const isPureNonNumberedSection =
        (volume !== null &&
          volumeSubRank !== VOLUME_SUB_RANK.MAIN &&
          !DIGIT_PATTERN.test(afterVolume)) ||
        (volume === null &&
          sectionRank !== SECTION_RANK.MAIN &&
          sectionRank !== SECTION_RANK.EXTRA);

      if (!isPureNonNumberedSection) {
        const trailing = TRAILING_STANDALONE_NUMBER_PATTERN.exec(partInfo.stripped);
        if (trailing?.[1] !== undefined) {
          const parsedTrailing = Number(trailing[1]);
          if (Number.isFinite(parsedTrailing)) {
            chapter = parsedTrailing;
          }
        }
      }
    }
  }

  return {
    sectionRank,
    volume,
    volumeSubRank,
    chapter,
    part,
    normalized,
  };
};

export const compareChapterTitles = (a: string, b: string): number => {
  const keyA = parseChapterSortKey(a);
  const keyB = parseChapterSortKey(b);

  if (keyA.sectionRank !== keyB.sectionRank) {
    return keyA.sectionRank - keyB.sectionRank;
  }
  const volumeA = keyA.volume ?? -1;
  const volumeB = keyB.volume ?? -1;
  if (volumeA !== volumeB) {
    return volumeA - volumeB;
  }
  if (keyA.volumeSubRank !== keyB.volumeSubRank) {
    return keyA.volumeSubRank - keyB.volumeSubRank;
  }
  const chapterA = keyA.chapter ?? -1;
  const chapterB = keyB.chapter ?? -1;
  if (chapterA !== chapterB) {
    return chapterA - chapterB;
  }
  if (keyA.part !== keyB.part) {
    return keyA.part - keyB.part;
  }
  const naturalTie = compareCjkNatural(keyA.normalized, keyB.normalized);
  if (naturalTie !== 0) {
    return naturalTie;
  }
  return a === b ? 0 : a < b ? -1 : 1;
};
