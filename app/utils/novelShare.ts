export const getNovelSelectionMenuPosition = (
  rect: { left: number; right: number; top: number; bottom: number },
  viewportWidth: number,
  viewportHeight: number,
) => {
  const left = Math.max(12, Math.min(viewportWidth - 148, (rect.left + rect.right - 136) / 2));
  const preferredTop =
    rect.bottom + 8 + 44 <= viewportHeight - 12 ? rect.bottom + 8 : rect.top - 52;
  return {
    left,
    top: Math.max(12, Math.min(viewportHeight - 56, preferredTop)),
    above: preferredTop < rect.top,
  };
};

export const normalizeNovelQuote = (text: string, maxLength = 300) => {
  const normalized = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');

  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
};

export const formatNovelChapterLabel = (no: number, title: string) =>
  title ? `第 ${no} 章 · ${title}` : `第 ${no} 章`;

export const NOVEL_POSTER_PALETTE = {
  cardBorder: '#e8eaef',
  quoteSurface: '#ffffff',
  footerSurface: '#f5f6f8',
  handsAlpha: 0.045,
  quoteMark: '#e08a4c',
  quoteText: '#1f2329',
  chapterText: '#5c6370',
  detailText: '#1f2329',
  authorText: '#555d6a',
  qrDark: '#1f2329',
  qrLight: '#ffffff',
  qrBorder: '#e5e7eb',
  qrCaption: '#68707d',
  logoFallback: '#5c6370',
} as const;

export const NOVEL_POSTER_METRICS = {
  cardLeft: 54,
  cardTop: 48,
  cardWidth: 792,
  cardRadius: 24,
  quoteTop: 196,
  quoteFont: '500 34px "Noto Serif SC", "Songti SC", "PingFang SC", serif',
  quoteMaxWidth: 660,
  quoteLineHeight: 58,
  quoteToMetadataGap: 60,
  metadataHeight: 68,
  detailFont: '700 24px "Noto Serif SC", "PingFang SC", serif',
  authorFont: '500 20px "PingFang SC", sans-serif',
  detailMaxWidth: 450,
  detailLineHeight: 34,
  authorLineHeight: 30,
  footerMinHeight: 204,
  footerBaseHeight: 136,
  qrSize: 120,
  qrPadding: 8,
  qrBlockHeight: 136,
} as const;

export const getNovelPosterLayout = (input: {
  quoteLineCount: number;
  titleLineCount: number;
  authorLineCount: number;
}) => {
  const quoteLineCount = Math.max(1, input.quoteLineCount);
  const titleLineCount = Math.max(1, input.titleLineCount);
  const authorLineCount = Math.max(1, input.authorLineCount);
  const quoteTop = NOVEL_POSTER_METRICS.quoteTop;
  const quoteBottom = quoteTop + (quoteLineCount - 1) * NOVEL_POSTER_METRICS.quoteLineHeight;
  const metadataTop = quoteBottom + NOVEL_POSTER_METRICS.quoteToMetadataGap;
  const cardBottom = metadataTop + NOVEL_POSTER_METRICS.metadataHeight;
  const footerTop = cardBottom;
  const footerHeight = Math.max(
    NOVEL_POSTER_METRICS.footerMinHeight,
    NOVEL_POSTER_METRICS.footerBaseHeight +
      titleLineCount * NOVEL_POSTER_METRICS.detailLineHeight +
      authorLineCount * NOVEL_POSTER_METRICS.authorLineHeight,
  );
  const qrBlockHeight = NOVEL_POSTER_METRICS.qrBlockHeight;
  const metadataContentCenterY = footerHeight / 2;
  const qrTop = footerTop + metadataContentCenterY - qrBlockHeight / 2;

  return {
    quoteTop,
    metadataTop,
    cardBottom,
    footerTop,
    footerHeight,
    metadataContentCenterY,
    qrTop,
    qrBlockHeight,
    canvasHeight: footerTop + footerHeight - NOVEL_POSTER_METRICS.cardTop,
  };
};

export interface NovelShareData {
  quote: string;
  title: string;
  author: string;
  chapterLabel: string;
  shareUrl: string;
}

export const createNovelShareData = (input: {
  quote: string;
  title: string;
  author: string;
  chapterNo: number;
  chapterTitle: string;
  shareUrl: string;
}): NovelShareData => ({
  quote: normalizeNovelQuote(input.quote),
  title: input.title,
  author: input.author,
  chapterLabel: formatNovelChapterLabel(input.chapterNo, input.chapterTitle),
  shareUrl: input.shareUrl,
});
