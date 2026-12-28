<script setup lang="ts">
import type { PublicFeaturedItem } from '@moelian/contracts/public';

const props = defineProps<{
  items: ReadonlyArray<PublicFeaturedItem>;
}>();

const activeIndex = ref(0);

watch(
  () => props.items.length,
  (nextTotal) => {
    if (nextTotal === 0 || activeIndex.value >= nextTotal) {
      activeIndex.value = 0;
    }
  },
);
</script>

<template>
  <div class="featured-shell home-section-shell">
    <div class="featured-shell__desktop">
      <HomeFeaturedDesktop v-model:active-index="activeIndex" :items />
    </div>
    <div class="featured-shell__mobile">
      <HomeFeaturedMobile v-model:active-index="activeIndex" :items />
    </div>
  </div>
</template>

<style scoped>
.featured-shell {
  padding-bottom: 16px;
}

.featured-shell__mobile {
  display: none;
}

@media (max-width: 760px) {
  .featured-shell {
    max-width: none;
    padding: 0;
  }

  .featured-shell__desktop {
    display: none;
  }

  .featured-shell__mobile {
    display: block;
  }
}
</style>
