<script setup lang="ts">
import { storeToRefs } from 'pinia';

import { useTipStore } from '#imports';

defineOptions({ name: 'GlobalTip' });

// 从 store 中获取状态
const tipStore = useTipStore();
const { isVisible, message, color, timeout, location, icon } = storeToRefs(tipStore);
</script>

<template>
  <v-snackbar v-model="isVisible" :color :timeout :location>
    <div class="d-flex align-center w-100">
      <v-icon v-if="icon" :icon class="me-2" />
      <div>
        {{ message }}
      </div>
    </div>

    <template #actions>
      <v-btn icon="mdi-close" variant="text" @click="isVisible = false" />
    </template>
  </v-snackbar>
</template>
