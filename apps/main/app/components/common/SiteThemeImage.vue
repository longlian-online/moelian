<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    variant: 'logo' | 'orange';
    alt?: string;
    imgWidth?: number | string;
    imgHeight?: number | string;
  }>(),
  {
    alt: '',
    imgWidth: undefined,
    imgHeight: undefined,
  },
);

const THEME_IMAGE_DIMENSIONS = {
  logo: { width: 960, height: 320 },
  orange: { width: 300, height: 400 },
} as const;

const { hasSeasonalTheme } = useSiteTheme();
const resolvedWidth = computed(() => props.imgWidth ?? THEME_IMAGE_DIMENSIONS[props.variant].width);
const resolvedHeight = computed(
  () => props.imgHeight ?? THEME_IMAGE_DIMENSIONS[props.variant].height,
);
const defaultSrc = computed(() =>
  props.variant === 'logo' ? SITE_THEMES.default.logo : SITE_THEMES.default.orangeLogo,
);
const seasonalSrc = computed(() =>
  props.variant === 'logo'
    ? SITE_THEMES[ACTIVE_SITE_THEME].logo
    : SITE_THEMES[ACTIVE_SITE_THEME].orangeLogo,
);
</script>

<template>
  <span class="site-theme-image">
    <template v-if="hasSeasonalTheme">
      <img
        class="site-theme-image__img site-theme-image__img--default"
        :src="defaultSrc"
        :width="resolvedWidth"
        :height="resolvedHeight"
        :alt
        loading="lazy"
      />
      <img
        class="site-theme-image__img site-theme-image__img--seasonal"
        :src="seasonalSrc"
        :width="resolvedWidth"
        :height="resolvedHeight"
        :alt
        loading="lazy"
      />
    </template>
    <img
      v-else
      class="site-theme-image__img"
      :src="defaultSrc"
      :width="resolvedWidth"
      :height="resolvedHeight"
      :alt
      loading="lazy"
    />
  </span>
</template>

<style scoped>
.site-theme-image {
  display: inline-block;
  line-height: 0;
}
.site-theme-image__img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.site-theme-image__img--default {
  display: none;
}
.site-theme-image__img--seasonal {
  display: block;
}
:global(html[data-site-theme='default'] .site-theme-image__img--default) {
  display: block;
}
:global(html[data-site-theme='default'] .site-theme-image__img--seasonal) {
  display: none;
}
</style>
