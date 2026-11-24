<script setup lang="ts">
import QRCode from 'qrcode';

import { publicAssets } from '~/utils/assets';
import {
  downloadPosterImage,
  drawImageContain,
  loadImage,
  roundedRect,
} from '~/utils/posterCanvas';

const props = defineProps<{
  coverUrl?: string;
  shareUrl: string;
  title?: string;
  author?: string;
  group?: string | null;
}>();

const { $tip } = useNuxtApp();
const posterCanvas = useTemplateRef<HTMLCanvasElement>('posterCanvas');
const posterImage = ref('');
const isGenerating = ref(false);
const canSystemShare = ref(false);
onMounted(() => {
  canSystemShare.value = typeof navigator.share === 'function';
});
const fallbackText = (value: string | null | undefined, fallback: string) =>
  value !== undefined && value !== null && value !== '' ? value : fallback;
const systemShare = async () => {
  if (!canSystemShare.value) return;
  try {
    await navigator.share({
      title: fallbackText(props.title, '作品分享'),
      text: '想推荐给喜欢百合的你',
      url: props.shareUrl,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return;
    $tip('系统分享失败，可以复制分享链接', { color: 'error' });
  }
};
const COVER_X = 218;
const COVER_Y = 182;
const COVER_WIDTH = 500;
const COVER_HEIGHT = 690;
const CARD_PADDING = 32;
const CARD_LEFT = COVER_X - CARD_PADDING;
const CARD_TOP = 80;
const POSTER_WIDTH = COVER_WIDTH + CARD_PADDING * 2;
const COVER_RIGHT = COVER_X + COVER_WIDTH;
const DETAILS_TOP = COVER_Y + COVER_HEIGHT + 44;
const QR_SIZE = 140;
const QR_LEFT = COVER_RIGHT - QR_SIZE;
const DETAILS_WIDTH = QR_LEFT - COVER_X - 24;
const POSTER_HEIGHT = DETAILS_TOP + QR_SIZE + 54 - CARD_TOP;

const drawBookCoverFront = (ctx: CanvasRenderingContext2D, image: HTMLImageElement) => {
  const ratio = COVER_WIDTH / COVER_HEIGHT;
  const sourceWidth = Math.min(image.naturalWidth, image.naturalHeight * ratio);
  const sourceHeight = sourceWidth / ratio;
  ctx.drawImage(
    image,
    (image.naturalWidth - sourceWidth) / 2,
    (image.naturalHeight - sourceHeight) / 2,
    sourceWidth,
    sourceHeight,
    COVER_X,
    COVER_Y,
    COVER_WIDTH,
    COVER_HEIGHT,
  );
};

const drawWrappedText = (
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number,
) => {
  const characters = Array.from(
    new Intl.Segmenter('zh-CN', { granularity: 'grapheme' }).segment(text),
    (item) => item.segment,
  );
  const lines: Array<string> = [];
  let line = '';
  for (let index = 0; index < characters.length; index += 1) {
    const character = characters[index] ?? '';
    const candidate = line + character;
    if (!line || ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
      continue;
    }
    lines.push(line);
    line = character;
    if (lines.length === maxLines - 1) {
      const remaining = line + characters.slice(index + 1).join('');
      lines.push(truncateText(ctx, remaining, maxWidth));
      line = '';
      break;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  for (const [index, content] of lines.entries()) {
    ctx.fillText(content, x, y + index * lineHeight);
  }
  return lines.length;
};

const truncateText = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number) => {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let result = text;
  while (result && ctx.measureText(`${result}…`).width > maxWidth) {
    result = result.slice(0, -1);
  }
  return `${result}…`;
};

const drawFallbackCover = (ctx: CanvasRenderingContext2D) => {
  const gradient = ctx.createLinearGradient(
    COVER_X,
    COVER_Y,
    COVER_X + COVER_WIDTH,
    COVER_Y + COVER_HEIGHT,
  );
  gradient.addColorStop(0, '#ffb7c5');
  gradient.addColorStop(0.55, '#d9c7ff');
  gradient.addColorStop(1, '#bdebf2');
  ctx.fillStyle = gradient;
  ctx.fillRect(COVER_X, COVER_Y, COVER_WIDTH, COVER_HEIGHT);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  ctx.font = '700 42px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('夢怜龍華', COVER_X + COVER_WIDTH / 2, 505);
  ctx.font = '500 24px sans-serif';
  ctx.fillText('发现值得阅读的故事', COVER_X + COVER_WIDTH / 2, 555);
};

// 与新版 Book3D 一致：封面正放，右后方叠两层薄纸页。
const drawBookStructure = (ctx: CanvasRenderingContext2D) => {
  ctx.save();
  ctx.shadowColor = 'rgba(71, 53, 49, 0.16)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 12;
  for (const [offset, color] of [
    [24, '#e3dfe1'],
    [12, '#eeedee'],
  ] as const) {
    ctx.fillStyle = color;
    roundedRect(ctx, COVER_X + offset, COVER_Y + offset, COVER_WIDTH, COVER_HEIGHT, 14);
    ctx.fill();
  }
  ctx.restore();
};

const generateCard = async () => {
  const canvas = posterCanvas.value;
  if (!canvas || !props.shareUrl || isGenerating.value) return;
  isGenerating.value = true;
  try {
    canvas.width = POSTER_WIDTH;
    canvas.height = POSTER_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器不支持生成分享海报');

    ctx.translate(-CARD_LEFT, -CARD_TOP);
    roundedRect(ctx, CARD_LEFT, CARD_TOP, POSTER_WIDTH, POSTER_HEIGHT, 24);
    ctx.clip();
    ctx.fillStyle = '#fff8f5';
    ctx.fillRect(CARD_LEFT, CARD_TOP, POSTER_WIDTH, POSTER_HEIGHT);
    const searchHeight = 58;
    const searchY = 131 - searchHeight / 2;
    const searchCenterY = searchY + searchHeight / 2;
    const logoWidth = 184;
    const logoPadding = 16;
    const iconWidth = 54;
    const searchTextWidth = COVER_WIDTH - logoWidth - iconWidth;
    const searchLabel = fallbackText(props.group?.trim(), props.author?.trim() ?? '');

    ctx.save();
    roundedRect(ctx, COVER_X, searchY, COVER_WIDTH, searchHeight, 13);
    ctx.clip();
    ctx.fillStyle = '#fffdfc';
    ctx.fillRect(COVER_X, searchY, COVER_WIDTH, searchHeight);
    try {
      const logo = await loadImage(publicAssets.logo, 'anonymous');
      ctx.globalCompositeOperation = 'multiply';
      drawImageContain(
        ctx,
        logo,
        COVER_X + logoPadding,
        searchY,
        logoWidth - logoPadding * 2,
        searchHeight,
      );
      ctx.globalCompositeOperation = 'source-over';
    } catch {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#b54c6b';
      ctx.font = '800 23px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('moelian', COVER_X + logoWidth / 2, searchCenterY);
    }

    ctx.fillStyle = '#604e4b';
    ctx.font = '700 24px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      truncateText(ctx, searchLabel, searchTextWidth - 24),
      COVER_X + logoWidth + searchTextWidth / 2,
      searchCenterY,
    );
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = '#e6d4c3';
    ctx.lineWidth = 2;
    roundedRect(ctx, COVER_X, searchY, COVER_WIDTH, searchHeight, 13);
    ctx.stroke();

    const dividerX = COVER_X + logoWidth;
    ctx.beginPath();
    ctx.moveTo(dividerX, searchY + 13);
    ctx.lineTo(dividerX, searchY + searchHeight - 13);
    ctx.stroke();

    const iconX = COVER_RIGHT - iconWidth / 2;
    ctx.strokeStyle = '#a96843';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(iconX - 2, searchCenterY - 2, 8, 0, Math.PI * 2);
    ctx.moveTo(iconX + 4, searchCenterY + 4);
    ctx.lineTo(iconX + 10, searchCenterY + 10);
    ctx.stroke();
    ctx.restore();
    let coverImage: HTMLImageElement | undefined;
    if (props.coverUrl) {
      try {
        coverImage = await loadImage(props.coverUrl, 'anonymous');
      } catch {
        coverImage = undefined;
      }
    }
    drawBookStructure(ctx);
    ctx.save();
    roundedRect(ctx, COVER_X, COVER_Y, COVER_WIDTH, COVER_HEIGHT, 14);
    ctx.clip();
    if (coverImage) {
      drawBookCoverFront(ctx, coverImage);
    } else {
      drawFallbackCover(ctx);
    }
    ctx.restore();

    const accentColor = '#ef83a3';
    const accentFade = 'rgba(239, 131, 163, 0)';
    ctx.fillStyle = accentColor;
    roundedRect(ctx, COVER_X, DETAILS_TOP, 5, 32, 2.5);
    ctx.fill();

    const titleInset = 18;
    ctx.fillStyle = '#604e4b';
    ctx.font = '800 30px "Noto Serif SC", "Songti SC", serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    drawWrappedText(
      ctx,
      fallbackText(props.title, '发现一部好作品'),
      COVER_X + titleInset,
      DETAILS_TOP,
      DETAILS_WIDTH - titleInset,
      38,
      3,
    );

    const authorInset = 32;
    const authorY = DETAILS_TOP + QR_SIZE + 10;
    ctx.save();
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ff8fa3';
    ctx.font = '900 17px sans-serif';
    ctx.fillText('BY', COVER_X, authorY);
    ctx.fillStyle = '#8f7774';
    ctx.font = '800 26px sans-serif';
    const author = truncateText(
      ctx,
      fallbackText(props.author, '夢怜龍華汉化组'),
      DETAILS_WIDTH - authorInset,
    );
    ctx.fillText(author, COVER_X + authorInset, authorY);

    const underlineWidth = Math.max(118, authorInset + ctx.measureText(author).width);
    const underline = ctx.createLinearGradient(COVER_X, 0, COVER_X + underlineWidth, 0);
    underline.addColorStop(0, accentColor);
    underline.addColorStop(1, accentFade);
    ctx.fillStyle = underline;
    roundedRect(ctx, COVER_X, authorY + 14, underlineWidth, 5, 2.5);
    ctx.fill();
    ctx.restore();

    const qrDataUrl = await QRCode.toDataURL(props.shareUrl, {
      width: 210,
      margin: 1,
      color: { dark: '#5a463d', light: '#ffffff' },
    });
    const qrImage = await loadImage(qrDataUrl, 'anonymous');
    ctx.drawImage(qrImage, QR_LEFT, DETAILS_TOP, QR_SIZE, QR_SIZE);
    ctx.fillStyle = '#9b7f7f';
    ctx.font = '700 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('想推荐给喜欢百合的你', QR_LEFT + QR_SIZE / 2, DETAILS_TOP + QR_SIZE + 10);

    posterImage.value = canvas.toDataURL('image/png');
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : '分享海报生成失败';
    $tip(message, { color: 'error', icon: 'mdi-alert-circle' });
  } finally {
    isGenerating.value = false;
  }
};

const downloadPoster = () => {
  if (!posterImage.value) return;
  downloadPosterImage(posterImage.value, fallbackText(props.title, '作品分享'), '分享海报');
  $tip('分享海报已保存', { color: 'success', icon: 'mdi-download' });
};

const copyShareLink = async () => {
  const shareText = `这部作品想推荐给喜欢百合的你：\n${props.shareUrl}`;
  try {
    await navigator.clipboard.writeText(shareText);
    $tip('分享链接已复制', {
      color: 'success',
      icon: 'mdi-check-circle',
    });
  } catch {
    $tip('复制失败，请稍后重试', {
      color: 'error',
      icon: 'mdi-alert-circle',
    });
  }
};

defineExpose({ generateCard, downloadPoster });
</script>

<template>
  <div class="share-poster-wrapper">
    <div class="share-poster-preview">
      <v-skeleton-loader v-if="isGenerating" type="image" class="poster-skeleton" />
      <img
        v-else-if="posterImage"
        :src="posterImage"
        alt="作品分享海报"
        class="share-poster-image"
      />
    </div>
    <canvas ref="posterCanvas" class="share-poster-canvas" />
    <div class="share-actions">
      <v-btn
        class="share-action-btn share-action-system"
        color="#a77770"
        prepend-icon="mdi-share-variant-outline"
        size="large"
        variant="flat"
        :disabled="!canSystemShare"
        :title="canSystemShare ? '打开系统分享' : '当前浏览器不支持系统分享，请使用分享链接'"
        @click="systemShare"
        >系统分享</v-btn
      >
      <v-btn
        class="share-action-btn"
        color="#a77770"
        prepend-icon="mdi-download"
        variant="outlined"
        size="large"
        :disabled="!posterImage || isGenerating"
        :loading="isGenerating"
        @click="downloadPoster"
      >
        下载海报
      </v-btn>
      <v-btn
        class="share-action-btn"
        color="#a77770"
        prepend-icon="mdi-link-variant"
        size="large"
        variant="outlined"
        @click="copyShareLink"
      >
        分享链接
      </v-btn>
    </div>
  </div>
</template>

<style scoped>
.share-poster-wrapper {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-height: 0;
  max-height: calc(100dvh - 150px);
  overflow: hidden;
}
.share-poster-preview {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-height: 0;
  flex: 1 1 auto;
}
.poster-skeleton {
  min-height: 420px;
}
.poster-skeleton,
.share-poster-image {
  width: 100%;
  max-height: min(66vh, 660px);
}
.share-poster-image {
  display: block;
  width: auto;
  max-width: 100%;
  min-height: 0;
  object-fit: contain;
}
.share-poster-canvas {
  display: none;
}
.share-action-system {
  grid-column: 1 / -1;
}
.share-actions {
  flex-shrink: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.share-action-btn {
  border-radius: 12px !important;
  font-weight: 800 !important;
  letter-spacing: 0.06em !important;
}
</style>
