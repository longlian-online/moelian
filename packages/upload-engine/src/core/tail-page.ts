import { extractFileStem } from './key-layout.ts';
import { normalizeUnicodeName } from './title-cleaner.ts';

export const TAIL_PAGE_FLAG_REASONS = {
  SENTINEL_NUMBERING: '疑似汉化组尾页（99x 编号）',
  RECRUIT_OR_PROMO: '疑似招募或宣传尾页',
} as const;
export type TailPageFlagReason =
  (typeof TAIL_PAGE_FLAG_REASONS)[keyof typeof TAIL_PAGE_FLAG_REASONS];

export interface TailPageContext {
  readonly totalPages?: number;
}

export interface TailPageFlagResult {
  readonly flaggedReason?: TailPageFlagReason;
}

const HIGH_PAGE_COUNT_EXEMPTION_THRESHOLD = 900;

const RECRUIT_CJK_PATTERN =
  /招募|招新|招聘|招人|宣传页|宣傳頁|推广页|推廣頁|广告页|廣告頁|尾页|尾頁|版权声明|版權聲明|免责声明|免責聲明|汉化声明|漢化聲明|人员名单|人員名單/;

// amor 来自真实汉化组尾页水印样本（如 999-Amor_.jpg / 998Amor  拷贝.jpg）
const RECRUIT_ASCII_PATTERN =
  /(?:^|[^a-z])(?:amor|recruitment|recruit|credits?|staff)(?=$|[^a-z])/i;

const SENTINEL_PREFIX_PATTERN = /^0*99[089]\D/;
const SENTINEL_PURE_DIGIT_PATTERN = /^0*99[089]$/;

export const detectSuspiciousTailPage = (
  rawFileName: string,
  context?: TailPageContext,
): TailPageFlagResult => {
  const stem = extractFileStem(normalizeUnicodeName(rawFileName)).trim();
  if (stem.length === 0) {
    return {};
  }

  if (RECRUIT_CJK_PATTERN.test(stem) || RECRUIT_ASCII_PATTERN.test(stem)) {
    return { flaggedReason: TAIL_PAGE_FLAG_REASONS.RECRUIT_OR_PROMO };
  }

  if (SENTINEL_PREFIX_PATTERN.test(stem)) {
    return { flaggedReason: TAIL_PAGE_FLAG_REASONS.SENTINEL_NUMBERING };
  }

  if (
    SENTINEL_PURE_DIGIT_PATTERN.test(stem) &&
    (context?.totalPages === undefined || context.totalPages < HIGH_PAGE_COUNT_EXEMPTION_THRESHOLD)
  ) {
    return { flaggedReason: TAIL_PAGE_FLAG_REASONS.SENTINEL_NUMBERING };
  }

  return {};
};
