<script setup lang="ts">
import {
  OG_BRAND_COPY,
  OG_FONT_FAMILY,
  resolveOgCoverAllowedOrigins,
  sanitizeOgCoverUrl,
} from '#shared/seo/og-card';
import { siteMeta } from '#shared/seo/site-meta';
import shareHands from '~/assets/images/novel-share-yuri-hands.webp';
import defaultLogo from '~/assets/themes/default/logo.webp';

interface Props {
  variant?: 'work' | 'page';
  title?: string;
  subtitle?: string;
  author?: string;
  group?: string;
  cover?: string;
}

const props = withDefaults(defineProps<Props>(), {
  variant: 'page',
  title: OG_BRAND_COPY.homeTitle,
  subtitle: OG_BRAND_COPY.homeSubtitle,
  author: '',
  group: '',
  cover: '',
});

// nuxt-og-image 解码 URL 参数时会把纯数字或布尔字面量强转为非 string，统一归一化防 TypeError。
const toPropText = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
};

const runtimeConfig = useRuntimeConfig();

const safeVariant = computed<'work' | 'page'>(() => (props.variant === 'work' ? 'work' : 'page'));
const safeTitle = computed(() => toPropText(props.title).trim() || siteMeta.name);
const safeSubtitle = computed(() => toPropText(props.subtitle).trim());

const safeCoverUrl = computed(() =>
  sanitizeOgCoverUrl(props.cover, {
    allowedOrigins: resolveOgCoverAllowedOrigins({
      siteUrl: runtimeConfig.public.siteUrl,
      apiBaseUrl: runtimeConfig.public.apiBaseUrl,
      extraOrigins: runtimeConfig.public.ogImageAllowedOrigins,
    }),
  }),
);

const creditLine = computed(() => {
  const author = toPropText(props.author).trim();
  const group = toPropText(props.group).trim();
  if (author && group) return `${author} · ${group}`;
  return author || group;
});

const pageTitleFontSize = computed(() => {
  const { length } = safeTitle.value;
  if (length <= 5) return '68px';
  if (length <= 10) return '60px';
  return '50px';
});

const rootStyle = {
  width: '1200px',
  height: '630px',
  display: 'flex',
  position: 'relative' as const,
  overflow: 'hidden' as const,
  background: '#fff8f5',
  fontFamily: `'${OG_FONT_FAMILY}', serif`,
  color: '#5a463d',
};
</script>

<template>
  <div :style="rootStyle">
    <div
      v-if="safeVariant === 'work'"
      style="
        width: 1200px;
        height: 630px;
        display: flex;
        flex-direction: row;
        align-items: center;
        padding: 76px 76px 76px 84px;
        gap: 68px;
      "
    >
      <div
        style="
          width: 336px;
          height: 478px;
          flex-shrink: 0;
          border-radius: 12px;
          overflow: hidden;
          box-shadow:
            0 24px 48px rgba(90, 70, 61, 0.16),
            0 4px 12px rgba(90, 70, 61, 0.08);
          background: linear-gradient(145deg, #ffb7c5 0%, #d9c7ff 55%, #bdebf2 100%);
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 14px;
        "
      >
        <img
          v-if="safeCoverUrl"
          :src="safeCoverUrl"
          :alt="safeTitle"
          width="336"
          height="478"
          style="width: 336px; height: 478px; object-fit: cover"
        />
        <template v-else>
          <div
            style="
              font-size: 38px;
              font-weight: 700;
              color: rgba(255, 255, 255, 0.92);
              letter-spacing: 4px;
            "
          >
            夢怜龍華
          </div>
          <div
            style="
              font-size: 19px;
              font-weight: 400;
              color: rgba(255, 255, 255, 0.85);
              letter-spacing: 2px;
            "
          >
            发现值得阅读的故事
          </div>
        </template>
      </div>

      <div
        style="
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          flex: 1;
          min-width: 0;
          height: 478px;
          padding: 8px 0 12px;
        "
      >
        <div style="display: flex; align-items: center">
          <img
            :src="defaultLogo"
            alt="moelian"
            width="138"
            height="46"
            style="width: 138px; height: 46px; object-fit: contain"
          />
        </div>

        <div style="display: flex; flex-direction: column; gap: 22px">
          <div
            style="
              font-size: 48px;
              font-weight: 700;
              line-height: 1.28;
              color: #5a463d;
              line-clamp: 2;
              text-overflow: ellipsis;
              overflow: hidden;
            "
          >
            {{ safeTitle }}
          </div>

          <div
            v-if="creditLine"
            style="
              font-size: 27px;
              font-weight: 400;
              line-height: 1.4;
              color: #8f7774;
              white-space: nowrap;
              overflow: hidden;
              text-overflow: ellipsis;
            "
          >
            {{ creditLine }}
          </div>
        </div>
      </div>
    </div>

    <div
      v-else
      style="
        position: relative;
        width: 1200px;
        height: 630px;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        overflow: hidden;
      "
    >
      <img
        :src="shareHands"
        alt=""
        width="960"
        height="548"
        style="
          position: absolute;
          left: 120px;
          top: 52px;
          width: 960px;
          height: 548px;
          opacity: 0.055;
          object-fit: contain;
        "
      />

      <div
        style="
          position: relative;
          display: flex;
          flex-direction: column;
          align-items: center;
          text-align: center;
          gap: 26px;
          padding: 0 100px;
        "
      >
        <img
          :src="defaultLogo"
          alt="moelian"
          width="180"
          height="60"
          style="width: 180px; height: 60px; object-fit: contain"
        />

        <div style="width: 40px; height: 2px; border-radius: 999px; background: #e6c5ce" />

        <div
          :style="{
            fontSize: pageTitleFontSize,
            fontWeight: 700,
            lineHeight: 1.22,
            color: '#5a463d',
            letterSpacing: '2px',
            lineClamp: 2,
            textOverflow: 'ellipsis',
            overflow: 'hidden',
          }"
        >
          {{ safeTitle }}
        </div>

        <div
          v-if="safeSubtitle"
          style="
            font-size: 25px;
            font-weight: 400;
            line-height: 1.5;
            color: #8f7774;
            letter-spacing: 1.5px;
          "
        >
          {{ safeSubtitle }}
        </div>
      </div>
    </div>
  </div>
</template>
