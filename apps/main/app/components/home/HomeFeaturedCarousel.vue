<script setup lang="ts">
import type { PublicFeaturedItem } from '@moelian/contracts/public';
import type { HomeContentScope } from '~/utils/homeSections';

const props = defineProps<{
  items: ReadonlyArray<PublicFeaturedItem>;
  contentScope: HomeContentScope;
}>();

const emit = defineEmits<{
  resetScope: [];
}>();

const activeIndex = ref(0);

const scopeEmptyLabel = computed(() =>
  props.contentScope === 'manga'
    ? '当前筛选下暂无精选漫画'
    : props.contentScope === 'novel'
      ? '当前筛选下暂无精选小说'
      : '暂无精选作品',
);

watch(
  () => [props.items.length, props.contentScope] as const,
  ([nextTotal, nextScope], prev) => {
    if (nextScope !== prev[1] || nextTotal === 0 || activeIndex.value >= nextTotal) {
      activeIndex.value = 0;
    }
  },
);
</script>

<template>
  <div class="featured-shell home-section-shell">
    <div v-if="items.length === 0" class="featured-shell__empty home-paper-card">
      <EmptyState
        :title="scopeEmptyLabel"
        description="切回「全部作品」即可浏览本期全部编辑精选。"
        action-label="查看全部精选"
        @action="emit('resetScope')"
      />
    </div>
    <template v-else>
      <div class="featured-shell__desktop">
        <HomeFeaturedDesktop v-model:active-index="activeIndex" :items />
      </div>
      <div class="featured-shell__mobile">
        <HomeFeaturedMobile v-model:active-index="activeIndex" :items />
      </div>
    </template>
  </div>
</template>

<style scoped>
.featured-shell {
  padding-top: 0;
  padding-bottom: 28px;
}

.featured-shell :deep(.home-paper-card) {
  border-top: 0;
  border-top-left-radius: 0;
  border-top-right-radius: 0;
}

.featured-shell__mobile {
  display: none;
}

.featured-shell__empty {
  padding: 24px 16px;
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

  .featured-shell__empty {
    min-height: calc(100svh - 57px - 45px - var(--site-bottom-nav-offset, 48px));
    margin: 0;
    border: 0;
    border-radius: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }
}
</style>
