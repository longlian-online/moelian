import { describe, expect, it } from 'vitest';

import { detectSuspiciousTailPage, TAIL_PAGE_FLAG_REASONS } from '../../src/core/index.ts';

describe('tail-page', () => {
  it('100% 命中真实汉化组尾页与招募宣传样本并支持路径与 NFD 输入', () => {
    expect(detectSuspiciousTailPage('999-Amor_.jpg')).toEqual({
      flaggedReason: TAIL_PAGE_FLAG_REASONS.RECRUIT_OR_PROMO,
    });
    expect(detectSuspiciousTailPage('998Amor  拷贝.jpg')).toEqual({
      flaggedReason: TAIL_PAGE_FLAG_REASONS.RECRUIT_OR_PROMO,
    });
    expect(detectSuspiciousTailPage('999Q-07.jpg')).toEqual({
      flaggedReason: TAIL_PAGE_FLAG_REASONS.SENTINEL_NUMBERING,
    });
    expect(detectSuspiciousTailPage('990P-《合创少女》.jpg')).toEqual({
      flaggedReason: TAIL_PAGE_FLAG_REASONS.SENTINEL_NUMBERING,
    });
    expect(detectSuspiciousTailPage('999P-胡桃.jpg')).toEqual({
      flaggedReason: TAIL_PAGE_FLAG_REASONS.SENTINEL_NUMBERING,
    });
    expect(detectSuspiciousTailPage('招募页.png')).toEqual({
      flaggedReason: TAIL_PAGE_FLAG_REASONS.RECRUIT_OR_PROMO,
    });
    expect(detectSuspiciousTailPage('招新公告.webp')).toEqual({
      flaggedReason: TAIL_PAGE_FLAG_REASONS.RECRUIT_OR_PROMO,
    });
    expect(detectSuspiciousTailPage('credit.jpg')).toEqual({
      flaggedReason: TAIL_PAGE_FLAG_REASONS.RECRUIT_OR_PROMO,
    });
    expect(detectSuspiciousTailPage('staff_list.png')).toEqual({
      flaggedReason: TAIL_PAGE_FLAG_REASONS.RECRUIT_OR_PROMO,
    });
    expect(detectSuspiciousTailPage('sub/999-Amor_.jpg')).toEqual({
      flaggedReason: TAIL_PAGE_FLAG_REASONS.RECRUIT_OR_PROMO,
    });
    expect(detectSuspiciousTailPage('999P-くす\u3099しろ.jpg')).toEqual({
      flaggedReason: TAIL_PAGE_FLAG_REASONS.SENTINEL_NUMBERING,
    });
    expect(detectSuspiciousTailPage('999.jpg')).toEqual({
      flaggedReason: TAIL_PAGE_FLAG_REASONS.SENTINEL_NUMBERING,
    });
    expect(detectSuspiciousTailPage('0998.png', { totalPages: 40 })).toEqual({
      flaggedReason: TAIL_PAGE_FLAG_REASONS.SENTINEL_NUMBERING,
    });
  });

  it('对常规漫画页、千页合集与相似英文单词保持零误报', () => {
    expect(detectSuspiciousTailPage('001.jpg')).toEqual({});
    expect(detectSuspiciousTailPage('036.webp')).toEqual({});
    expect(detectSuspiciousTailPage('099.jpg')).toEqual({});
    expect(detectSuspiciousTailPage('99.jpg')).toEqual({});
    expect(detectSuspiciousTailPage('991.jpg')).toEqual({});
    expect(detectSuspiciousTailPage('000998.webp', { totalPages: 1000 })).toEqual({});
    expect(detectSuspiciousTailPage('000999.webp', { totalPages: 900 })).toEqual({});
    expect(detectSuspiciousTailPage('armor.jpg')).toEqual({});
    expect(detectSuspiciousTailPage('glamor_01.jpg')).toEqual({});
    expect(detectSuspiciousTailPage('accredited_02.png')).toEqual({});
    expect(detectSuspiciousTailPage('')).toEqual({});
  });
});
