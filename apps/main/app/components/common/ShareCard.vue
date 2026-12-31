<script setup lang="ts">
const props = defineProps<{
  coverUrl?: string | null;
  shareUrl: string;
  title?: string;
  author?: string;
  group?: string | null;
  closable?: boolean;
}>();

const emit = defineEmits<{ close: [] }>();

const tip = useTip();
const { themeConfig } = useSiteTheme();
const posterCanvas = useTemplateRef<HTMLCanvasElement>('posterCanvas');
const posterImage = ref('');
const posterFile = ref<File | null>(null);
const isGenerating = ref(false);
const hasError = ref(false);
const isSharing = ref(false);
const canSystemShare = ref(false);
const showSkeleton = computed(() => isGenerating.value || (!posterImage.value && !hasError.value));
onMounted(() => {
  canSystemShare.value = canSharePosterImage();
});
const fallbackText = (value: string | null | undefined, fallback: string) =>
  value !== undefined && value !== null && value !== '' ? value : fallback;
const systemShare = async () => {
  if (!canSystemShare.value || isGenerating.value || isSharing.value) return;
  const canvas = posterCanvas.value;
  const file =
    posterFile.value ??
    (canvas
      ? await createPosterImageFile(canvas, fallbackText(props.title, '作品分享'), '分享海报')
      : null);
  if (!file) {
    tip.error('海报图片暂未就绪，请稍后重试');
    return;
  }
  isSharing.value = true;
  try {
    const result = await sharePosterImageFile(file);
    if (result === 'unsupported') {
      tip.warning('当前浏览器不支持分享图片，请点击上方按钮下载海报');
    }
  } catch {
    tip.error('系统分享失败，可点击上方按钮下载海报');
  } finally {
    isSharing.value = false;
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
  hasError.value = false;
  posterFile.value = null;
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
      const logo = await loadImage(themeConfig.value.logo, 'anonymous');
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

    const { default: QRCode } = await import('qrcode');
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
    // 预生成 File 对象，点击「系统分享」时可直接同步触发 navigator.share，避免移动端手势激活过期。
    posterFile.value = await createPosterImageFile(
      canvas,
      fallbackText(props.title, '作品分享'),
      '分享海报',
    );
  } catch (error: unknown) {
    hasError.value = true;
    const message = error instanceof Error ? error.message : '分享海报生成失败';
    tip.error(message);
  } finally {
    isGenerating.value = false;
  }
};

const downloadPoster = () => {
  if (!posterImage.value) return;
  downloadPosterImage(posterImage.value, fallbackText(props.title, '作品分享'), '分享海报');
  tip.success('分享海报已保存', { icon: 'download' });
};

const copyShareLink = async () => {
  const shareText = `这部作品想推荐给喜欢百合的你：\n${props.shareUrl}`;
  try {
    await navigator.clipboard.writeText(shareText);
    tip.success('分享链接已复制');
  } catch {
    tip.error('复制失败，请稍后重试');
  }
};

defineExpose({ generateCard, downloadPoster });
</script>

<template>
  <div class="share-poster-wrapper">
    <div class="share-poster-header">
      <h3 class="share-poster-title">生成分享海报</h3>
      <div class="share-header-actions">
        <VBtn
          class="share-icon-btn"
          icon="mdi:download"
          color="#7d5a54"
          size="38"
          variant="tonal"
          title="下载海报"
          aria-label="下载海报"
          :disabled="!posterImage || isGenerating"
          :loading="isGenerating"
          @click="downloadPoster"
        />
        <VBtn
          class="share-icon-btn"
          icon="mdi:link-variant"
          color="#7d5a54"
          size="38"
          variant="tonal"
          title="复制分享链接"
          aria-label="分享链接"
          @click="copyShareLink"
        />
        <span v-if="closable" class="share-header-divider" aria-hidden="true" />
        <VBtn
          v-if="closable"
          class="share-icon-btn share-close-btn"
          icon="mdi:close"
          color="#5a463d"
          size="38"
          title="关闭分享海报"
          aria-label="关闭分享海报"
          variant="tonal"
          @click="emit('close')"
        />
      </div>
    </div>
    <div class="share-poster-preview">
      <div v-if="showSkeleton" class="poster-skeleton" aria-hidden="true">
        <div class="poster-skeleton__bar moelian-skeleton" />
        <div class="poster-skeleton__cover moelian-skeleton" />
        <div class="poster-skeleton__footer">
          <div class="poster-skeleton__meta">
            <span class="poster-skeleton__line poster-skeleton__line--title moelian-skeleton" />
            <span
              class="poster-skeleton__line poster-skeleton__line--title-short moelian-skeleton"
            />
            <span class="poster-skeleton__line poster-skeleton__line--author moelian-skeleton" />
          </div>
          <div class="poster-skeleton__qr-col">
            <span class="poster-skeleton__qr moelian-skeleton" />
            <span class="poster-skeleton__line poster-skeleton__line--caption moelian-skeleton" />
          </div>
        </div>
      </div>
      <img
        v-else-if="posterImage"
        :src="posterImage"
        alt="作品分享海报"
        class="share-poster-image"
      />
    </div>
    <canvas ref="posterCanvas" class="share-poster-canvas" />
    <div v-if="canSystemShare" class="share-actions">
      <VBtn
        class="share-action-btn share-action-system"
        color="#a77770"
        prepend-icon="mdi:share-variant-outline"
        size="large"
        variant="flat"
        block
        :disabled="!posterImage || isGenerating || isSharing"
        :loading="isSharing"
        title="系统分享海报图片"
        @click="systemShare"
      >
        系统分享
      </VBtn>
    </div>
  </div>
</template>

<style scoped>
.share-poster-wrapper {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-height: 0;
  max-height: calc(100dvh - 72px);
  overflow: hidden;
}
.share-poster-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-shrink: 0;
}
.share-poster-title {
  font-size: 18px;
  font-weight: 900;
  color: #5a463d;
  margin: 0;
  white-space: nowrap;
}
.share-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.share-header-divider {
  width: 1px;
  height: 18px;
  background: rgba(90, 70, 61, 0.16);
  margin-inline: 2px;
}
.share-icon-btn {
  border-radius: 50% !important;
}
.share-poster-preview {
  --poster-max-height: min(68vh, 660px);
  display: flex;
  flex-direction: column;
  align-items: center;
  min-height: 0;
  flex: 1 1 auto;
}
.poster-skeleton {
  box-sizing: border-box;
  width: min(100%, calc(var(--poster-max-height) * 564 / 1030));
  max-height: var(--poster-max-height);
  aspect-ratio: 564 / 1030;
  padding: 14px 20px 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  border-radius: 14px;
  background: #fff8f5;
  box-shadow: 0 8px 24px rgba(90, 70, 61, 0.1);
}
.poster-skeleton__bar {
  width: 100%;
  aspect-ratio: 500 / 58;
  flex-shrink: 0;
  border-radius: 8px;
}
.poster-skeleton__cover {
  flex: 1 1 auto;
  min-height: 0;
  border-radius: 10px;
}
.poster-skeleton__footer {
  margin-top: 8px;
  display: flex;
  align-items: stretch;
  gap: 14px;
  flex-shrink: 0;
}
.poster-skeleton__meta {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.poster-skeleton__line {
  display: block;
  border-radius: 999px;
}
.poster-skeleton__line--title {
  width: 92%;
  height: 15px;
}
.poster-skeleton__line--title-short {
  width: 64%;
  height: 15px;
}
.poster-skeleton__line--author {
  margin-top: auto;
  width: 52%;
  height: 12px;
}
.poster-skeleton__qr-col {
  width: 28%;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}
.poster-skeleton__qr {
  display: block;
  width: 100%;
  aspect-ratio: 1;
  border-radius: 6px;
}
.poster-skeleton__line--caption {
  width: 88%;
  height: 9px;
}
.share-poster-image {
  display: block;
  width: auto;
  max-width: 100%;
  max-height: var(--poster-max-height);
  min-height: 0;
  object-fit: contain;
  border-radius: 14px;
  box-shadow: 0 8px 24px rgba(90, 70, 61, 0.1);
}
.share-poster-canvas {
  display: none;
}
.share-actions {
  flex-shrink: 0;
  display: flex;
}
.share-action-btn {
  font-weight: 800 !important;
  letter-spacing: 0.08em !important;
}
.share-action-system {
  height: 46px !important;
  border-radius: 999px !important;
  background: linear-gradient(135deg, #b9857d, #9b6a63) !important;
  color: #fffaf4 !important;
  box-shadow: 0 8px 18px rgba(155, 106, 99, 0.24) !important;
}
</style>
