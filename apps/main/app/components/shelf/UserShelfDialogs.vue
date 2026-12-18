<script setup lang="ts">
defineProps<{
  confirmTitle: string;
  confirmMessage: string;
  confirmActionText: string;
  busy: boolean;
}>();

const emit = defineEmits<{
  confirm: [];
}>();

const confirmOpen = defineModel<boolean>('confirmOpen', { required: true });
</script>

<template>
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
