import { WORK_COVER_DIMENSIONS } from '@moelian/contracts/common';

import type { UploadEngine } from './types.ts';

export const DEFAULT_COVER_WIDTH = WORK_COVER_DIMENSIONS.width;
export const DEFAULT_COVER_HEIGHT = WORK_COVER_DIMENSIONS.height;
export const DEFAULT_COVER_BACKGROUND_URL = '/default-cover.webp';

export interface GenerateDefaultCoverOptions {
  author: string;
  title: string;
  backgroundUrl?: string;
}

const BASE_COVER_WIDTH = 278;
const CANVAS_SCALE = DEFAULT_COVER_WIDTH / BASE_COVER_WIDTH;
const FALLBACK_BG_COLOR = '#fef08a';
const TITLE_COLORS: ReadonlyArray<string> = ['#B59A72', '#E28766', '#3E91B3'];
const TITLE_BACKGROUND_COLOR = 'rgba(240,230,210,0.9)';
const BACKGROUND_RADIUS = 8 * CANVAS_SCALE;
const AUTHOR_FONT_SIZE = 18 * CANVAS_SCALE;
const AUTHOR_LINE_HEIGHT = 24 * CANVAS_SCALE;
const AUTHOR_STROKE_WIDTH = 1.5 * CANVAS_SCALE;
const AUTHOR_Y = DEFAULT_COVER_HEIGHT - 80 * CANVAS_SCALE;
const TITLE_FONT_SIZE = 28 * CANVAS_SCALE;
const TITLE_LINE_HEIGHT = 36 * CANVAS_SCALE;
const TITLE_STROKE_WIDTH = 3 * CANVAS_SCALE;
const TITLE_MAX_WIDTH = 218 * CANVAS_SCALE;
const TITLE_PADDING_Y = 10 * CANVAS_SCALE;
const INVALID_FILENAME_CHARS = /[\\/:*?"<>|]/g;
const PNG_MIME_TYPE = 'image/png';

export const loadImageElement = (imageSrc: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    if (!imageSrc.startsWith('blob:') && !imageSrc.startsWith('data:')) {
      image.crossOrigin = 'anonymous';
    }
    image.addEventListener('load', () => resolve(image), { once: true });
    image.addEventListener('error', () => reject(new Error('无法加载封面图片')), {
      once: true,
    });
    image.src = imageSrc;
  });

const exportCanvasToPngFile = async (
  canvas: Pick<HTMLCanvasElement, 'toBlob'>,
  fileName: string,
): Promise<File> => {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (!result) {
        reject(new Error('无法生成默认封面'));
      } else {
        resolve(result);
      }
    }, PNG_MIME_TYPE);
  });
  return new File([blob], fileName, {
    type: PNG_MIME_TYPE,
    lastModified: Date.now(),
  });
};

const GRAPHEME_SEGMENTER = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const splitGraphemes = (text: string): Array<string> =>
  Array.from(GRAPHEME_SEGMENTER.segment(text), (segment) => segment.segment);

const resolveOutputFileName = (title: string): string => {
  const cleaned = title.trim().replace(INVALID_FILENAME_CHARS, '_');
  const base = cleaned.length > 0 ? cleaned : 'default-cover';
  return `${base}.webp`;
};

const drawColoredLine = (
  ctx: CanvasRenderingContext2D,
  lineText: string,
  startX: number,
  startY: number,
  colors: ReadonlyArray<string>,
): void => {
  let currentX = startX;
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = TITLE_STROKE_WIDTH;
  ctx.textAlign = 'left';

  const characters = splitGraphemes(lineText);
  for (const [index, char] of characters.entries()) {
    const color = colors[index % colors.length] ?? '#B59A72';
    ctx.strokeText(char, currentX, startY);
    ctx.fillStyle = color;
    ctx.fillText(char, currentX, startY);
    currentX += ctx.measureText(char).width;
  }
};

const roundRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void => {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.arcTo(x + width, y, x + width, y + radius, radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.arcTo(x + width, y + height, x + width - radius, y + height, radius);
  ctx.lineTo(x + radius, y + height);
  ctx.arcTo(x, y + height, x, y + height - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
  ctx.fill();
};

const drawTexts = (ctx: CanvasRenderingContext2D, author: string, title: string): void => {
  const centerX = DEFAULT_COVER_WIDTH / 2;

  ctx.fillStyle = '#3f3f46';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = AUTHOR_STROKE_WIDTH;
  ctx.font = `normal ${AUTHOR_FONT_SIZE}px "Microsoft YaHei", "Noto Sans JP", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  ctx.strokeText(author, centerX, AUTHOR_Y);
  ctx.fillText(author, centerX, AUTHOR_Y);

  ctx.font = `bold ${TITLE_FONT_SIZE}px "Noto Serif JP", serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  const chars = splitGraphemes(title);
  const lines: Array<string> = [];
  let currentLine = '';

  for (const [index, char] of chars.entries()) {
    const testLine = currentLine + char;
    if (ctx.measureText(testLine).width > TITLE_MAX_WIDTH && currentLine.length > 0) {
      lines.push(currentLine);
      currentLine = char;
      if (lines.length === 2) {
        lines.push(chars.slice(index).join(''));
        break;
      }
    } else {
      currentLine = testLine;
    }
  }
  if (currentLine) {
    lines.push(currentLine);
  }

  const line1 = lines[0] ?? '';
  let line2 = lines[1] ?? '';

  if (lines.length > 2) {
    const remainingGraphemes = splitGraphemes(lines.slice(1).join(''));
    line2 = '';
    const ellipsis = '...';
    const ellipsisWidth = ctx.measureText(ellipsis).width;
    for (const grapheme of remainingGraphemes) {
      const testLine = line2 + grapheme;
      if (ctx.measureText(testLine).width + ellipsisWidth > TITLE_MAX_WIDTH) {
        line2 += ellipsis;
        break;
      }
      line2 = testLine;
    }
  }

  const totalLines = line2 ? 2 : 1;
  const totalBgHeight = totalLines * TITLE_LINE_HEIGHT + 2 * TITLE_PADDING_Y;
  const backgroundBottomY = AUTHOR_Y - AUTHOR_LINE_HEIGHT;
  const backgroundTopY = backgroundBottomY - totalBgHeight;
  const line1Y = backgroundTopY + TITLE_PADDING_Y + TITLE_LINE_HEIGHT / 2;
  const line2Y = line1Y + TITLE_LINE_HEIGHT;

  ctx.fillStyle = TITLE_BACKGROUND_COLOR;
  roundRect(ctx, 0, backgroundTopY, DEFAULT_COVER_WIDTH, totalBgHeight, BACKGROUND_RADIUS);

  if (line1) {
    const x = centerX - ctx.measureText(line1).width / 2;
    drawColoredLine(ctx, line1, x, line1Y, TITLE_COLORS);
  }
  if (line2) {
    const x = centerX - ctx.measureText(line2).width / 2;
    drawColoredLine(ctx, line2, x, line2Y, TITLE_COLORS);
  }
};

export const generateDefaultCoverFile = async (
  { author, title, backgroundUrl }: GenerateDefaultCoverOptions,
  prepareAsset: UploadEngine['prepareAsset'],
): Promise<File> => {
  const canvas = document.createElement('canvas');
  canvas.width = DEFAULT_COVER_WIDTH;
  canvas.height = DEFAULT_COVER_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (ctx === null) {
    throw new Error('无法创建封面画布上下文');
  }

  const resolvedUrl =
    backgroundUrl !== undefined && backgroundUrl.trim().length > 0
      ? backgroundUrl
      : DEFAULT_COVER_BACKGROUND_URL;
  let bgImg: HTMLImageElement | null = null;
  try {
    bgImg = await loadImageElement(resolvedUrl);
  } catch {
    // pass
  }

  if (bgImg !== null) {
    ctx.drawImage(bgImg, 0, 0, DEFAULT_COVER_WIDTH, DEFAULT_COVER_HEIGHT);
  } else {
    ctx.fillStyle = FALLBACK_BG_COLOR;
    ctx.fillRect(0, 0, DEFAULT_COVER_WIDTH, DEFAULT_COVER_HEIGHT);
  }

  drawTexts(ctx, author, title);
  const pngFile = await exportCanvasToPngFile(canvas, 'default-cover.png');
  const prepared = await prepareAsset(pngFile, {
    profile: 'workDefaultCover',
    outputFileName: resolveOutputFileName(title),
  });
  return prepared.file;
};
