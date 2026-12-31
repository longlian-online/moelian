<script setup lang="ts">
import { PublicWorkSort } from '@moelian/contracts/common';
import type { LengthType, SerialStatus } from '@moelian/contracts/common';
import type { FloatingFilterOption } from '~/components/common/FloatingFilterRow.vue';

const props = defineProps<{
  contentType: LibraryContentKind;
  sortType: PublicWorkSort;
  lengthType?: LengthType;
  serialStatus?: SerialStatus;
}>();

const emit = defineEmits<{
  'update:sortType': [value: PublicWorkSort];
  'update:lengthType': [value: LengthType | undefined];
  'update:serialStatus': [value: SerialStatus | undefined];
  reset: [];
}>();

const ALL_OPTION_KEY = '__all__' as const;
type LengthOptionKey = typeof ALL_OPTION_KEY | LengthType;
type SerialOptionKey = typeof ALL_OPTION_KEY | SerialStatus;

const isPublishSort = computed(() => props.sortType === PublicWorkSort.PUBLISH);
const sortLabel = computed(() => (isPublishSort.value ? '最新上架' : '最新更新'));
const sortHint = computed(() =>
  isPublishSort.value ? '当前：最新上架，点击切换为最新更新' : '当前：最新更新，点击切换为最新上架',
);

const activeLabels = computed<Array<string>>(() => {
  const labels: Array<string> = [];
  if (props.lengthType !== undefined) {
    labels.push(WORK_LENGTH_LABELS[props.lengthType]);
  }
  if (props.serialStatus !== undefined) {
    labels.push(WORK_SERIAL_STATUS_LABELS[props.serialStatus]);
  }
  return labels;
});

const hasActiveFilter = computed(() => activeLabels.value.length > 0);
const filterLabel = computed(() =>
  activeLabels.value.length > 0 ? activeLabels.value.join(' · ') : '筛选',
);

const lengthFilterOptions = computed<Array<FloatingFilterOption<LengthOptionKey>>>(() => [
  { key: ALL_OPTION_KEY, label: '全部', active: props.lengthType === undefined },
  ...WORK_LENGTH_OPTIONS[props.contentType].map((option) => ({
    key: option.value,
    label: option.label,
    title: option.rangeHint,
    active: props.lengthType === option.value,
  })),
]);

const serialFilterOptions = computed<Array<FloatingFilterOption<SerialOptionKey>>>(() => [
  { key: ALL_OPTION_KEY, label: '全部', active: props.serialStatus === undefined },
  ...WORK_SERIAL_STATUS_OPTIONS.map((option) => ({
    key: option.value,
    label: option.label,
    active: props.serialStatus === option.value,
  })),
]);

const toggleSort = () => {
  emit('update:sortType', isPublishSort.value ? PublicWorkSort.UPDATE : PublicWorkSort.PUBLISH);
};

const handleLengthSelect = (key: LengthOptionKey) => {
  const next = key === ALL_OPTION_KEY || key === props.lengthType ? undefined : key;
  if (next === props.lengthType) return;
  emit('update:lengthType', next);
};

const handleSerialStatusSelect = (key: SerialOptionKey) => {
  const next = key === ALL_OPTION_KEY || key === props.serialStatus ? undefined : key;
  if (next === props.serialStatus) return;
  emit('update:serialStatus', next);
};
</script>

<template>
  <FloatingFilterDock
    aria-label="作品排序与筛选"
    popover-aria-label="筛选条件"
    :quick-label="sortLabel"
    :quick-active="isPublishSort"
    :quick-hint="sortHint"
    :quick-spin-step="isPublishSort ? 1 : 0"
    :filter-label
    :filter-active="hasActiveFilter"
    :show-reset="hasActiveFilter"
    @quick:click="toggleSort"
    @reset="emit('reset')"
  >
    <FloatingFilterRow
      label="篇幅"
      aria-label="按篇幅筛选"
      :options="lengthFilterOptions"
      @select="handleLengthSelect"
    />
    <FloatingFilterRow
      label="连载"
      aria-label="按连载状态筛选"
      :options="serialFilterOptions"
      @select="handleSerialStatusSelect"
    />
  </FloatingFilterDock>
</template>
