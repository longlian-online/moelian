<script setup lang="ts">
import type { UserShelfSort } from '@moelian/contracts/user';

defineProps<{
  currentSort: UserShelfSort;
  confirmTitle: string;
  confirmMessage: string;
  confirmActionText: string;
  busy: boolean;
}>();

const emit = defineEmits<{
  'sort:select': [sort: UserShelfSort];
  confirm: [];
}>();

const sortOpen = defineModel<boolean>('sortOpen', { required: true });
const confirmOpen = defineModel<boolean>('confirmOpen', { required: true });

const sortOptions: Array<{ value: UserShelfSort; label: string }> = [
  { value: 'SAVED_AT', label: '最近加入' },
  { value: 'LAST_READ', label: '最近阅读' },
  { value: 'UPDATED', label: '最近更新' },
];
</script>

<template>
  <v-dialog v-model="sortOpen" max-width="380" theme="light">
    <v-card class="shelf-dialog-card" rounded="xl" :elevation="0">
      <div class="shelf-dialog-head">
        <h2 class="shelf-dialog-title">书架排序</h2>
        <v-btn
          icon="mdi-close"
          variant="text"
          size="small"
          color="#916f59"
          aria-label="关闭"
          @click="sortOpen = false"
        />
      </div>
      <div class="shelf-sort-list">
        <button
          v-for="opt in sortOptions"
          :key="opt.value"
          type="button"
          class="shelf-sort-option"
          :class="{ 'shelf-sort-option--active': currentSort === opt.value }"
          @click="
            emit('sort:select', opt.value);
            sortOpen = false;
          "
        >
          <span>{{ opt.label }}</span>
          <v-icon v-if="currentSort === opt.value" icon="mdi-check" size="18" />
        </button>
      </div>
    </v-card>
  </v-dialog>

  <v-dialog v-model="confirmOpen" max-width="400" :persistent="busy" theme="light">
    <v-card class="shelf-dialog-card" rounded="xl" :elevation="0">
      <div class="shelf-dialog-head">
        <h2 class="shelf-dialog-title">{{ confirmTitle }}</h2>
        <v-btn
          icon="mdi-close"
          variant="text"
          size="small"
          color="#916f59"
          aria-label="关闭"
          :disabled="busy"
          @click="confirmOpen = false"
        />
      </div>
      <p class="shelf-dialog-desc">{{ confirmMessage }}</p>
      <div class="shelf-dialog-actions">
        <button
          type="button"
          class="shelf-btn shelf-btn--secondary"
          :disabled="busy"
          @click="confirmOpen = false"
        >
          取消
        </button>
        <button
          type="button"
          class="shelf-btn shelf-btn--danger"
          :disabled="busy"
          @click="emit('confirm')"
        >
          {{ busy ? '处理中…' : confirmActionText }}
        </button>
      </div>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.shelf-dialog-card {
  padding: 22px 24px 24px;
  background: #fffdf8;
  border: 1px solid #e9dece;
  color: #503a30;
}

.shelf-dialog-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.shelf-dialog-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: #503a30;
}

.shelf-sort-list {
  display: flex;
  flex-direction: column;
}

.shelf-sort-option {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 4px;
  border: 0;
  border-top: 1px solid #e9dece;
  background: transparent;
  color: #503a30;
  font-size: 15px;
  cursor: pointer;
}

.shelf-sort-option--active {
  color: #ab6254;
  font-weight: 600;
}

.shelf-dialog-desc {
  margin: 4px 0 20px;
  font-size: 14px;
  line-height: 1.65;
  color: #896f60;
}

.shelf-dialog-actions {
  display: flex;
  gap: 10px;
}

.shelf-btn {
  flex: 1;
  height: 42px;
  border: 0;
  border-radius: 12px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

.shelf-btn:disabled {
  opacity: 0.55;
  cursor: default;
}

.shelf-btn--secondary {
  background: #f4ede4;
  color: #735643;
}

.shelf-btn--danger {
  background: #b14d4d;
  color: #fff;
}
</style>
