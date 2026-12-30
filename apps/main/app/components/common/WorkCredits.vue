<script setup lang="ts">
const props = defineProps<{
  author: string;
  group?: string | null;
  copyable?: boolean;
  compact?: boolean;
}>();

const { tooltipListeners } = useGlobalTooltip();

const displayAuthor = computed(() => {
  const trimmed = props.author.trim();
  return trimmed.length > 0 ? trimmed : '暂无';
});

const displayGroup = computed(() => props.group?.trim() ?? '');
</script>

<template>
  <div class="work-credits" :class="{ 'work-credits--compact': compact }">
    <div class="work-credits__item work-credits__item--author">
      <span class="work-credits__label">BY</span>
      <span
        v-bind="copyable ? tooltipListeners('右键复制作者', { copy: displayAuthor }) : {}"
        class="work-credits__value"
        :title="compact ? displayAuthor : undefined"
      >
        {{ displayAuthor }}
      </span>
      <div class="work-credits__underline" aria-hidden="true" />
    </div>

    <div v-if="displayGroup" class="work-credits__item work-credits__item--staff">
      <span class="work-credits__label">STAFF</span>
      <span class="work-credits__value" :title="compact ? displayGroup : undefined">
        {{ displayGroup }}
      </span>
      <div class="work-credits__underline" aria-hidden="true" />
    </div>
  </div>
</template>

<style scoped>
.work-credits {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 24px;
  align-items: flex-end;
  min-width: 0;
}

.work-credits__item {
  position: relative;
  display: inline-block;
  min-width: 0;
}

.work-credits__label {
  display: block;
  margin-bottom: -2px;
  font-size: 11px;
  font-weight: 900;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  line-height: 1.3;
}

.work-credits__value {
  display: block;
  font-size: 16px;
  font-weight: 700;
  line-height: 1.35;
  color: #7d5a5a;
  overflow-wrap: anywhere;
}

.work-credits__underline {
  margin-top: 4px;
  width: 100%;
  height: 3px;
  border-radius: 9999px;
}

.work-credits__item--author .work-credits__label {
  color: #ff9a9e;
}

.work-credits__item--author .work-credits__underline {
  background: linear-gradient(to right, #ff9a9e, transparent);
}

.work-credits__item--staff .work-credits__label {
  color: #a14d20;
}

.work-credits__item--staff .work-credits__underline {
  background: linear-gradient(to right, #efb27f, transparent);
}

.work-credits--compact {
  flex-wrap: nowrap;
  gap: 20px;
  overflow: hidden;
}

.work-credits--compact .work-credits__item {
  max-width: 100%;
  flex: 0 1 auto;
}

.work-credits--compact .work-credits__label {
  font-size: 10px;
}

.work-credits--compact .work-credits__value {
  font-size: 14px;
  line-height: 1.35;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.work-credits--compact .work-credits__underline {
  margin-top: 3px;
}
</style>
