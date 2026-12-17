<script setup lang="ts">
defineProps<{
  title: string;
  description?: string;
  actionLabel?: string;
  actionTo?: string;
  card?: boolean;
}>();

const emit = defineEmits<{
  action: [];
}>();

defineSlots<{
  action?(): unknown;
}>();
</script>

<template>
  <section class="empty-state" :class="{ 'empty-state--card': card }" role="status">
    <img :src="publicAssets.logo" alt="moelian" class="empty-state__logo" />
    <h2 class="empty-state__title">{{ title }}</h2>
    <p v-if="description" class="empty-state__desc">{{ description }}</p>
    <slot name="action">
      <NuxtLink v-if="actionLabel && actionTo" :to="actionTo" class="empty-state__action">
        {{ actionLabel }}
      </NuxtLink>
      <button
        v-else-if="actionLabel"
        type="button"
        class="empty-state__action"
        @click="emit('action')"
      >
        {{ actionLabel }}
      </button>
    </slot>
  </section>
</template>

<style scoped>
.empty-state {
  flex: 1;
  width: 100%;
  max-width: 460px;
  min-height: 52vh;
  margin: auto;
  padding: 24px 24px 10vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 14px;
}

.empty-state--card {
  flex: 0 0 auto;
  width: calc(100% - 32px);
  min-height: 0;
  padding: 36px 24px;
  transform: translateY(-4vh);
  background: #fffdf8;
  border: 1px solid #ece3d5;
  border-radius: 20px;
  box-shadow: 0 4px 20px rgb(111 81 55 / 6%);
}

.empty-state__logo {
  width: 150px;
  max-width: 50%;
  height: auto;
  margin-bottom: 4px;
  opacity: 0.8;
}

.empty-state__title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: #503a30;
}

.empty-state__desc {
  margin: 0;
  font-size: 14px;
  line-height: 1.65;
  color: #856753;
}

.empty-state__action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 132px;
  height: 40px;
  padding: 0 22px;
  border: 0;
  border-radius: 20px;
  background: #ae604e;
  color: #fff;
  font-size: 14px;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
}

.empty-state__action:hover {
  filter: brightness(1.06);
}
</style>
