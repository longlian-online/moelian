<script setup lang="ts">
import QRCode from 'qrcode';

import type { AnalyticsShareMethod } from '@moelian/contracts/public';

const props = defineProps<{
  workId?: number;
  chapterId?: number;
  quote: string;
  title: string;
  author: string;
  chapterLabel: string;
  shareUrl: string;
}>();

const emit = defineEmits<{ close: [] }>();

const { $tip } = useNuxtApp();
const { isMobile } = useDevice();

const reportQuoteShareAction = (method: AnalyticsShareMethod) => {
  if (props.workId === undefined) return;
  trackShareComplete({
    workId: props.workId,
    chapterId: props.chapterId,
    shareKind: 'novel_quote',
    method,
    surface: 'novel_reader',
    deviceType: resolveDeviceType(isMobile.value),
  });
};
const posterCanvas = useTemplateRef<HTMLCanvasElement>('posterCanvas');
const posterImage = ref('');
const posterFile = ref<File | null>(null);
const isGenerating = ref(false);
const canSystemShare = ref(false);

const LINE_START_FORBIDDEN_RE = /^[」』”’）)】》，。！？、；：…]/;

const getWrappedLines = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number) => {
  const lines: Array<string> = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const character of paragraph || ' ') {
      const candidate = line + character;
      if (
        !line ||
        ctx.measureText(candidate).width <= maxWidth ||
        LINE_START_FORBIDDEN_RE.test(character)
      ) {
        line = candidate;
        continue;
      }
      lines.push(line);
      line = character;
    }
    lines.push(line || ' ');
  }
  return lines;
};

const truncateLine = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number) => {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const characters = Array.from(
    new Intl.Segmenter('zh-CN', { granularity: 'grapheme' }).segment(text),
    (item) => item.segment,
  );
  let result = '';
  for (const character of characters) {
    if (ctx.measureText(`${result}${character}…`).width > maxWidth) break;
    result += character;
  }
  return `${result}…`;
};

const getChapterDisplayTitle = (chapterLabel: string) => {
  const parts = chapterLabel.split(' · ');
  const title = parts.length > 1 ? parts.slice(1).join(' · ').trim() : '';
  return title || chapterLabel.trim();
};

const drawTextLines = (
  ctx: CanvasRenderingContext2D,
  lines: Array<string>,
  x: number,
  y: number,
  lineHeight: number,
) => {
  for (const [index, line] of lines.entries()) {
    ctx.fillText(line, x, y + index * lineHeight);
  }
};

const generateCard = async () => {
  const canvas = posterCanvas.value;
  if (!canvas || isGenerating.value) return;

  isGenerating.value = true;
  posterImage.value = '';
  posterFile.value = null;
  try {
    canvas.width = NOVEL_POSTER_METRICS.cardWidth;
    canvas.height = 1;
    let ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器不支持生成分享海报');
    ctx.font = NOVEL_POSTER_METRICS.quoteFont;
    const quoteLines = getWrappedLines(ctx, props.quote, NOVEL_POSTER_METRICS.quoteMaxWidth);
    ctx.font = NOVEL_POSTER_METRICS.detailFont;
    const titleLines = getWrappedLines(ctx, props.title, NOVEL_POSTER_METRICS.detailMaxWidth);
    ctx.font = NOVEL_POSTER_METRICS.authorFont;
    const authorLines = getWrappedLines(ctx, props.author, NOVEL_POSTER_METRICS.detailMaxWidth);
    const layout = getNovelPosterLayout({
      quoteLineCount: quoteLines.length,
      titleLineCount: titleLines.length,
      authorLineCount: authorLines.length,
    });
    canvas.height = layout.canvasHeight;
    ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器不支持生成分享海报');

    const cardTop = NOVEL_POSTER_METRICS.cardTop;
    const cardLeft = NOVEL_POSTER_METRICS.cardLeft;
    const cardWidth = NOVEL_POSTER_METRICS.cardWidth;
    const cardBottom = layout.footerTop + layout.footerHeight;
    const cardHeight = cardBottom - cardTop;
    const contentLeft = 120;
    const contentRight = cardLeft + cardWidth - 66;
    // 保留卡片内元素的绘制坐标，将卡片左上角移到画布原点。
    ctx.translate(-cardLeft, -cardTop);

    ctx.fillStyle = NOVEL_POSTER_PALETTE.quoteSurface;
    roundedRect(ctx, cardLeft, cardTop, cardWidth, layout.cardBottom - cardTop, [
      NOVEL_POSTER_METRICS.cardRadius,
      NOVEL_POSTER_METRICS.cardRadius,
      0,
      0,
    ]);
    ctx.fill();

    ctx.fillStyle = NOVEL_POSTER_PALETTE.footerSurface;
    roundedRect(ctx, cardLeft, layout.footerTop, cardWidth, layout.footerHeight, [
      0,
      0,
      NOVEL_POSTER_METRICS.cardRadius,
      NOVEL_POSTER_METRICS.cardRadius,
    ]);
    ctx.fill();

    ctx.fillStyle = NOVEL_POSTER_PALETTE.quoteSurface;
    ctx.beginPath();
    ctx.moveTo(contentLeft + 24, layout.footerTop - 1);
    ctx.lineTo(contentLeft + 52, layout.footerTop - 1);
    ctx.lineTo(contentLeft + 38, layout.footerTop + 14);
    ctx.closePath();
    ctx.fill();

    try {
      const hands = await loadImage(publicAssets.shareHands);
      ctx.save();
      roundedRect(ctx, cardLeft, cardTop, cardWidth, cardHeight, NOVEL_POSTER_METRICS.cardRadius);
      ctx.clip();
      ctx.globalAlpha = NOVEL_POSTER_PALETTE.handsAlpha;
      drawImageContain(ctx, hands, cardLeft, cardTop, cardWidth, cardHeight);
      ctx.restore();
    } catch {
      // 装饰素材加载失败时不影响海报生成。
    }

    ctx.fillStyle = NOVEL_POSTER_PALETTE.quoteMark;
    ctx.font = '900 84px Georgia, serif';
    ctx.fillText('“', contentLeft - 8, layout.quoteTop - 48);

    ctx.fillStyle = NOVEL_POSTER_PALETTE.quoteText;
    ctx.font = NOVEL_POSTER_METRICS.quoteFont;
    drawTextLines(
      ctx,
      quoteLines,
      contentLeft,
      layout.quoteTop,
      NOVEL_POSTER_METRICS.quoteLineHeight,
    );

    const chapterTitle = getChapterDisplayTitle(props.chapterLabel);
    const attributionBaselineY = layout.metadataTop + 26;
    let logoWidth = 120;
    try {
      const logo = await loadImage(publicAssets.logo);
      const ratio = Math.min(168 / logo.naturalWidth, 44 / logo.naturalHeight);
      logoWidth = logo.naturalWidth * ratio;
      const height = logo.naturalHeight * ratio;
      ctx.drawImage(
        logo,
        contentRight - logoWidth,
        attributionBaselineY - height + 8,
        logoWidth,
        height,
      );
    } catch {
      ctx.fillStyle = NOVEL_POSTER_PALETTE.logoFallback;
      ctx.font = '800 28px serif';
      logoWidth = ctx.measureText('moelian').width;
      ctx.textAlign = 'right';
      ctx.fillText('moelian', contentRight, attributionBaselineY);
      ctx.textAlign = 'left';
    }
    const maxChapterWidth = Math.max(120, contentRight - contentLeft - logoWidth - 24);
    ctx.fillStyle = NOVEL_POSTER_PALETTE.chapterText;
    ctx.font = '500 22px "PingFang SC", sans-serif';
    ctx.fillText(
      truncateLine(ctx, chapterTitle, maxChapterWidth),
      contentLeft,
      attributionBaselineY,
    );

    const textBlockHeight =
      titleLines.length * NOVEL_POSTER_METRICS.detailLineHeight +
      8 +
      authorLines.length * NOVEL_POSTER_METRICS.authorLineHeight +
      26;
    const titleStartY = layout.footerTop + (layout.footerHeight - textBlockHeight) / 2 + 22;

    ctx.fillStyle = NOVEL_POSTER_PALETTE.detailText;
    ctx.font = NOVEL_POSTER_METRICS.detailFont;
    drawTextLines(ctx, titleLines, contentLeft, titleStartY, NOVEL_POSTER_METRICS.detailLineHeight);

    const authorStartY =
      titleStartY + titleLines.length * NOVEL_POSTER_METRICS.detailLineHeight + 4;
    ctx.fillStyle = NOVEL_POSTER_PALETTE.authorText;
    ctx.font = NOVEL_POSTER_METRICS.authorFont;
    drawTextLines(
      ctx,
      authorLines,
      contentLeft,
      authorStartY,
      NOVEL_POSTER_METRICS.authorLineHeight,
    );

    const captionY = authorStartY + authorLines.length * NOVEL_POSTER_METRICS.authorLineHeight + 6;
    ctx.fillStyle = NOVEL_POSTER_PALETTE.qrCaption;
    ctx.font = '500 17px "PingFang SC", sans-serif';
    ctx.fillText('扫码阅读 · 推荐给喜欢百合的你', contentLeft, captionY);

    const qrDataUrl = await QRCode.toDataURL(props.shareUrl, {
      width: 180,
      margin: 1,
      color: { dark: NOVEL_POSTER_PALETTE.qrDark, light: NOVEL_POSTER_PALETTE.qrLight },
    });
    const qr = await loadImage(qrDataUrl);
    const qrFrameSize = NOVEL_POSTER_METRICS.qrBlockHeight;
    const qrFrameX = contentRight - qrFrameSize;
    const qrFrameY = layout.qrTop;
    ctx.save();
    ctx.fillStyle = NOVEL_POSTER_PALETTE.qrLight;
    ctx.strokeStyle = NOVEL_POSTER_PALETTE.qrBorder;
    ctx.lineWidth = 1.5;
    roundedRect(ctx, qrFrameX, qrFrameY, qrFrameSize, qrFrameSize, 10);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    ctx.drawImage(
      qr,
      qrFrameX + NOVEL_POSTER_METRICS.qrPadding,
      qrFrameY + NOVEL_POSTER_METRICS.qrPadding,
      NOVEL_POSTER_METRICS.qrSize,
      NOVEL_POSTER_METRICS.qrSize,
    );

    ctx.save();
    ctx.strokeStyle = NOVEL_POSTER_PALETTE.cardBorder;
    ctx.lineWidth = 2;
    roundedRect(
      ctx,
      cardLeft + 1,
      cardTop + 1,
      cardWidth - 2,
      cardHeight - 2,
      NOVEL_POSTER_METRICS.cardRadius - 1,
    );
    ctx.stroke();
    ctx.restore();

    posterImage.value = canvas.toDataURL('image/png');
    posterFile.value = await createPosterImageFile(canvas, props.title, '选段分享');
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : '分享海报生成失败';
    $tip(message, { color: 'error', icon: 'mdi-alert-circle' });
  } finally {
    isGenerating.value = false;
  }
};

const downloadPoster = () => {
  if (!posterImage.value) return;
  downloadPosterImage(posterImage.value, props.title, '选段分享');
  reportQuoteShareAction('download');
  $tip('分享海报已保存', { color: 'success', icon: 'mdi-download' });
};

const sharePoster = async () => {
  const canvas = posterCanvas.value;
  const file =
    posterFile.value ??
    (canvas ? await createPosterImageFile(canvas, props.title, '选段分享') : null);
  if (!file) {
    downloadPoster();
    return;
  }

  try {
    const result = await sharePosterImageFile(file);
    if (result === 'shared') {
      reportQuoteShareAction('system_share');
    } else if (result === 'unsupported') {
      downloadPoster();
    }
  } catch {
    downloadPoster();
  }
};

onMounted(() => {
  canSystemShare.value = canSharePosterImage();
});

defineExpose({ generateCard, downloadPoster });
</script>

<template>
  <div class="novel-quote-share-card">
    <div class="novel-quote-share-card__header">
      <strong>安利选段</strong
      ><v-btn
        icon="mdi-close"
        color="#5a463d"
        size="44"
        title="关闭分享海报"
        variant="tonal"
        aria-label="关闭分享海报"
        @click="emit('close')"
      />
    </div>
    <div class="novel-quote-share-card__preview">
      <v-skeleton-loader
        v-if="isGenerating"
        type="image"
        class="novel-quote-share-card__skeleton"
      />
      <img
        v-else-if="posterImage"
        :src="posterImage"
        alt="小说选段分享海报"
        class="novel-quote-share-card__image"
      />
    </div>
    <canvas ref="posterCanvas" class="novel-quote-share-card__canvas" />
    <v-fade-transition>
      <div class="novel-quote-share-card__actions">
        <v-btn
          v-if="canSystemShare"
          :disabled="!posterImage || isGenerating"
          color="#a77770"
          prepend-icon="mdi-share-variant-outline"
          aria-label="系统分享"
          title="系统分享"
          @click="sharePoster"
        >
          系统分享
        </v-btn>
        <v-btn
          color="#a77770"
          prepend-icon="mdi-download"
          :disabled="!posterImage || isGenerating"
          aria-label="保存海报"
          title="保存海报"
          @click="downloadPoster"
        >
          保存海报
        </v-btn>
      </div>
    </v-fade-transition>
  </div>
</template>

<style scoped>
.novel-quote-share-card {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 20px;
  background: #fffaf4;
  max-height: calc(100dvh - 48px);
  min-height: 0;
  overflow: hidden;
  border-radius: 20px;
}

.novel-quote-share-card__preview,
.novel-quote-share-card__skeleton,
.novel-quote-share-card__image {
  width: 100%;
  border-radius: 16px;
}

.novel-quote-share-card__preview {
  min-height: 0;
  flex: 1 1 auto;
  overflow: auto;
}

.novel-quote-share-card__image {
  display: block;
  box-shadow: 0 8px 24px rgba(90, 70, 61, 0.08);
}

.novel-quote-share-card__canvas {
  display: none;
}

.novel-quote-share-card__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  color: #5a463d;
}
.novel-quote-share-card__actions {
  flex-shrink: 0;
  display: flex;
  justify-content: center;
  gap: 12px;
}
</style>
