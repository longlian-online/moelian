import { describe, expect, it } from 'vitest';

import {
  createNovelShareData,
  formatNovelChapterLabel,
  getNovelPosterLayout,
  getNovelSelectionMenuPosition,
  normalizeNovelQuote,
  NOVEL_POSTER_METRICS,
  NOVEL_POSTER_PALETTE,
} from '~/utils/novelShare';

const hexToRelativeLuminance = (hex: string) => {
  const normalized = hex.replace('#', '');
  const channels = [0, 2, 4].map((offset) => {
    const srgb = Number.parseInt(normalized.slice(offset, offset + 2), 16) / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  const [r = 0, g = 0, b = 0] = channels;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const getContrastRatio = (foreground: string, background: string) => {
  const l1 = hexToRelativeLuminance(foreground);
  const l2 = hexToRelativeLuminance(background);
  const [bright, dark] = l1 >= l2 ? [l1, l2] : [l2, l1];
  return (bright + 0.05) / (dark + 0.05);
};

describe('小说选段分享', () => {
  it('移除选中文本中的空白行并保留正常换行', () => {
    expect(normalizeNovelQuote('  第一段 内容  \n \t\n\n  第二段\t内容  ')).toBe(
      '第一段 内容\n第二段\t内容',
    );
  });

  it('超过海报容量时保留完整前缀并用省略号截断', () => {
    expect(normalizeNovelQuote('春'.repeat(11), 10)).toBe('春'.repeat(9) + '…');
  });

  it('将章节序号和标题格式化为海报元信息', () => {
    expect(formatNovelChapterLabel(12, '雨夜来信')).toBe('第 12 章 · 雨夜来信');
  });

  it('创建海报数据时清理空白行并保留引用的有效换行', () => {
    expect(
      createNovelShareData({
        quote: '  这是一段选中的话  \n\n  这是下一段  ',
        title: '雨季来信',
        author: '青鸟',
        chapterNo: 12,
        chapterTitle: '雨夜来信',
        shareUrl: 'https://moelian.example/novel/chapter/8',
      }),
    ).toEqual({
      quote: '这是一段选中的话\n这是下一段',
      title: '雨季来信',
      author: '青鸟',
      chapterLabel: '第 12 章 · 雨夜来信',
      shareUrl: 'https://moelian.example/novel/chapter/8',
    });
  });

  it('海报高度会随引用和作品标题的换行数增加，二维码对齐左侧信息区', () => {
    const compact = getNovelPosterLayout({
      quoteLineCount: 1,
      titleLineCount: 1,
      authorLineCount: 1,
    });
    const longQuote = getNovelPosterLayout({
      quoteLineCount: 5,
      titleLineCount: 1,
      authorLineCount: 1,
    });
    const longTitle = getNovelPosterLayout({
      quoteLineCount: 1,
      titleLineCount: 4,
      authorLineCount: 1,
    });
    const longAuthor = getNovelPosterLayout({
      quoteLineCount: 1,
      titleLineCount: 1,
      authorLineCount: 4,
    });

    expect(compact.canvasHeight).toBe(
      compact.footerTop + compact.footerHeight - NOVEL_POSTER_METRICS.cardTop,
    );
    expect(longQuote.canvasHeight).toBeGreaterThan(compact.canvasHeight);
    expect(longTitle.canvasHeight).toBeGreaterThan(compact.canvasHeight);
    expect(longAuthor.canvasHeight).toBeGreaterThan(compact.canvasHeight);
    expect(longAuthor.qrTop).toBeGreaterThan(compact.qrTop);
    expect(compact.quoteTop).toBeLessThan(300);
    expect(compact.qrTop + compact.qrBlockHeight / 2).toBe(
      compact.footerTop + compact.metadataContentCenterY,
    );
  });

  it('海报白底正文与浅灰底栏配色均满足清晰阅读对比度标准', () => {
    expect(NOVEL_POSTER_PALETTE.quoteSurface).toBe('#ffffff');
    expect(
      getContrastRatio(NOVEL_POSTER_PALETTE.quoteText, NOVEL_POSTER_PALETTE.quoteSurface),
    ).toBeGreaterThanOrEqual(12);
    expect(
      getContrastRatio(NOVEL_POSTER_PALETTE.chapterText, NOVEL_POSTER_PALETTE.quoteSurface),
    ).toBeGreaterThanOrEqual(5);
    expect(
      getContrastRatio(NOVEL_POSTER_PALETTE.detailText, NOVEL_POSTER_PALETTE.footerSurface),
    ).toBeGreaterThanOrEqual(12);
    expect(
      getContrastRatio(NOVEL_POSTER_PALETTE.authorText, NOVEL_POSTER_PALETTE.footerSurface),
    ).toBeGreaterThanOrEqual(5);
    expect(
      getContrastRatio(NOVEL_POSTER_PALETTE.qrCaption, NOVEL_POSTER_PALETTE.footerSurface),
    ).toBeGreaterThanOrEqual(4.5);
    expect(NOVEL_POSTER_PALETTE.handsAlpha).toBeGreaterThanOrEqual(0.03);
    expect(NOVEL_POSTER_PALETTE.handsAlpha).toBeLessThanOrEqual(0.06);
  });
});

describe('选段分享菜单位置', () => {
  it('靠近底部时放在选区上方并留出触摸空间', () => {
    const position = getNovelSelectionMenuPosition(
      { left: 250, right: 370, top: 700, bottom: 740 },
      390,
      760,
    );
    expect(position.top).toBeLessThan(700);
    expect(position.above).toBe(true);
    expect(position.left + 136).toBeLessThanOrEqual(378);
  });
  it('长选区超出视口时仍保持按钮可见', () => {
    const position = getNovelSelectionMenuPosition(
      { left: 0, right: 320, top: -500, bottom: 1500 },
      320,
      500,
    );
    expect(position.left).toBeGreaterThanOrEqual(12);
    expect(position.top).toBeGreaterThanOrEqual(12);
    expect(position.top + 44).toBeLessThanOrEqual(488);
  });
});
