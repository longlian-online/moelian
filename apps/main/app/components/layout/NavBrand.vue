<script setup lang="ts">
defineProps<{ compact?: boolean }>();
const { themeConfig } = useSiteTheme();
</script>

<template>
  <NuxtLink
    class="nav-brand"
    :class="{ 'nav-brand--compact': compact }"
    to="/manga"
    aria-label="moelian，返回首页"
  >
    <img class="brand-moelian" :src="themeConfig.logo" width="112" height="38" alt="moelian" />
  </NuxtLink>
</template>

<style scoped>
.nav-brand {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  text-decoration: none;
}
.brand-moelian {
  display: block;
  width: 112px;
  height: 38px;
  object-fit: contain;
}
.nav-brand:focus-visible {
  outline: 2px solid #b78079;
  outline-offset: 4px;
  border-radius: 4px;
}
.nav-brand--compact .brand-moelian {
  width: 86px;
  height: 34px;
}
</style>
