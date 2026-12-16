<script setup lang="ts">
import { z } from 'zod';

import { UserUpdateProfileBodySchema } from '@moelian/contracts/user';
import type { UserProfile } from '@moelian/contracts/user';

const emit = defineEmits<{ saved: [profile: UserProfile] }>();
const busy = defineModel<boolean>('busy', { required: true });

const authStore = useUserAuthStore();
const { user } = storeToRefs(authStore);
const { updateProfile } = authStore;
const nickname = ref(user.value?.nickname ?? '');
const attempted = ref(false);
const formError = ref('');

const validation = computed(() =>
  UserUpdateProfileBodySchema.safeParse({ nickname: nickname.value }),
);
const errors = computed(() =>
  attempted.value && !validation.value.success
    ? z.flattenError(validation.value.error).fieldErrors
    : {},
);
const unchanged = computed(() => nickname.value.trim() === (user.value?.nickname ?? ''));

watch(
  () => user.value?.nickname,
  (nextNickname) => {
    if (nextNickname !== undefined && !busy.value) {
      nickname.value = nextNickname;
    }
  },
);
watch(nickname, () => {
  formError.value = '';
});

const submit = async () => {
  if (busy.value || unchanged.value) return;
  attempted.value = true;
  formError.value = '';
  const result = validation.value;
  if (!result.success) return;

  busy.value = true;
  try {
    const updated = await updateProfile(result.data);
    emit('saved', updated);
  } catch (error: unknown) {
    formError.value = resolveOrpcErrorMessage(error, '保存失败，请重试');
  } finally {
    busy.value = false;
  }
};
</script>

<template>
  <form class="account-form" novalidate :aria-busy="busy" @submit.prevent="submit">
    <v-text-field
      v-model="nickname"
      label="昵称"
      name="nickname"
      placeholder="1-24 个字符"
      prepend-inner-icon="mdi-badge-account-horizontal-outline"
      :maxlength="24"
      :disabled="busy"
      :error-messages="errors.nickname"
      color="#c47c4e"
      density="comfortable"
      variant="outlined"
      rounded="lg"
      hide-details="auto"
      required
    />

    <p v-if="formError" class="account-form-error" role="alert">{{ formError }}</p>

    <v-btn
      type="submit"
      class="account-submit"
      color="#df9462"
      variant="flat"
      size="large"
      rounded="lg"
      :elevation="0"
      block
      :loading="busy"
      :disabled="busy || unchanged"
    >
      保存
    </v-btn>
  </form>
</template>
