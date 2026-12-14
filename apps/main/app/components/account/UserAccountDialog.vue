<script setup lang="ts">
import type { UserProfile } from '@moelian/contracts/user';

defineOptions({ name: 'UserAccountDialog' });

const { open, view, closeDialog } = useUserAccountDialog();
const { user } = useUserAuth();
const { $tip } = useNuxtApp();

const submitting = ref(false);
const loginIdentifier = ref('');
const bodyEl = useTemplateRef<HTMLElement>('bodyEl');
const viewTitle = computed(() => {
  if (view.value === 'register') return '注册账号';
  if (view.value === 'reset') return '找回密码';
  if (view.value === 'change') return '修改密码';
  return '';
});
const canBackToLogin = computed(() => view.value === 'register' || view.value === 'reset');

const prefersReducedMotion = () =>
  import.meta.client && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let heightTimer: ReturnType<typeof setTimeout> | undefined;

const resetBodyHeight = () => {
  clearTimeout(heightTimer);
  heightTimer = undefined;
  const el = bodyEl.value;
  if (!el) return;
  el.style.height = '';
  el.style.overflow = '';
};

watch(view, async () => {
  const el = bodyEl.value;
  if (!el || !open.value || prefersReducedMotion()) return;
  clearTimeout(heightTimer);
  const fromHeight = el.offsetHeight;
  await nextTick();
  el.style.height = '';
  const toHeight = el.offsetHeight;
  if (toHeight === fromHeight) {
    resetBodyHeight();
    return;
  }
  el.style.overflow = 'hidden';
  el.style.height = `${fromHeight}px`;
  void el.offsetHeight;
  el.style.height = `${toHeight}px`;
  heightTimer = setTimeout(resetBodyHeight, 220);
});

onBeforeUnmount(() => {
  clearTimeout(heightTimer);
});

const authenticated = () => {
  closeDialog();
  $tip('登录成功', { color: 'success' });
};

const registered = (profile: UserProfile) => {
  loginIdentifier.value = profile.username;
  view.value = 'login';
  $tip('注册成功，请登录', { color: 'success' });
};

const passwordSaved = (identifier: string) => {
  loginIdentifier.value = identifier;
  view.value = 'login';
  $tip('密码已更新，所有设备已退出，请重新登录。', { color: 'success' });
};

watch([user, submitting], ([profile, busy], [previous]) => {
  if (busy || !open.value) return;
  if (profile && (view.value !== 'change' || profile.id !== previous?.id)) {
    closeDialog();
    return;
  }
  if (!profile && view.value === 'change') {
    view.value = 'login';
  }
});

watch(open, (isOpen) => {
  if (!isOpen) {
    resetBodyHeight();
    loginIdentifier.value = '';
    view.value = 'login';
  }
});
</script>

<template>
  <v-dialog v-model="open" max-width="420" :persistent="submitting" scrollable>
    <v-card class="account-dialog-card" rounded="xl" :elevation="0">
      <div class="account-dialog-header">
        <div class="account-dialog-top">
          <v-btn
            v-if="canBackToLogin"
            icon="mdi-arrow-left"
            variant="text"
            size="small"
            color="#8b7561"
            aria-label="返回登录"
            :disabled="submitting"
            @click="view = 'login'"
          />
          <span v-else aria-hidden="true" />
          <img
            :src="publicAssets.logo"
            class="account-dialog-logo"
            width="156"
            height="52"
            alt="moelian"
          />
          <v-btn
            icon="mdi-close"
            variant="text"
            size="small"
            color="#8b7561"
            aria-label="关闭"
            :disabled="submitting"
            @click="closeDialog"
          />
        </div>
        <h2 v-if="viewTitle" class="account-dialog-title">{{ viewTitle }}</h2>
      </div>

      <div v-if="open" ref="bodyEl" class="account-dialog-body">
        <template v-if="view === 'login'">
          <UserLoginForm
            v-model:busy="submitting"
            :initial-identifier="loginIdentifier"
            @authenticated="authenticated"
          />
          <div class="account-footer">
            <button
              type="button"
              class="account-link-btn"
              :disabled="submitting"
              @click="view = 'reset'"
            >
              忘记密码？
            </button>
            <span>
              还没有账号？<button
                type="button"
                class="account-link-btn"
                :disabled="submitting"
                @click="view = 'register'"
              >
                立即注册
              </button>
            </span>
          </div>
        </template>

        <UserRegisterForm
          v-else-if="view === 'register'"
          v-model:busy="submitting"
          @registered="registered"
        />

        <UserPasswordForm
          v-else-if="view === 'reset'"
          v-model:busy="submitting"
          mode="reset"
          @done="passwordSaved"
          @cancel="view = 'login'"
        />

        <UserPasswordForm
          v-else
          v-model:busy="submitting"
          mode="change"
          @done="passwordSaved"
          @cancel="view = 'login'"
        />
      </div>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.account-dialog-card {
  width: 100%;
  max-height: calc(100svh - 48px);
  overflow-y: auto;
  padding: 24px 32px 26px;
  background: #fffcf6;
  border: 1px solid #e7d8c7;
  box-shadow: 0 10px 28px rgb(106 77 51 / 7%);
  color: #48392f;
}
.account-dialog-header {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding-bottom: 18px;
  margin-bottom: 20px;
  border-bottom: 1px solid #efe4d6;
}
.account-dialog-top {
  width: 100%;
  display: grid;
  grid-template-columns: 36px 1fr 36px;
  align-items: center;
  justify-items: center;
}
.account-dialog-logo {
  display: block;
  width: 156px;
  height: 52px;
  object-fit: contain;
}
.account-dialog-title {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0.06em;
  color: #4f3e33;
}
.account-dialog-body :deep(.account-form) {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.account-dialog-body :deep(.account-field) {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.account-dialog-body :deep(.account-label) {
  font-size: 13px;
  font-weight: 500;
  color: #655043;
}
.account-dialog-body :deep(.account-field .v-field) {
  background: #fff;
  overflow: hidden;
  color: #3f3128;
}
.account-dialog-body :deep(input:-webkit-autofill),
.account-dialog-body :deep(input:-webkit-autofill:hover),
.account-dialog-body :deep(input:-webkit-autofill:focus) {
  -webkit-box-shadow: 0 0 0 1000px #fff inset;
  box-shadow: 0 0 0 1000px #fff inset;
  -webkit-text-fill-color: #3f3128;
  caret-color: #3f3128;
}
.account-dialog-body :deep(.account-field .v-field:not(.v-field--error) .v-field__outline) {
  --v-field-border-opacity: 0.24;
  color: #b49a83;
}
.account-dialog-body :deep(.account-code-row) {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.account-dialog-body :deep(.account-code-row .v-text-field) {
  min-width: 0;
}
.account-dialog-body :deep(.account-form-note) {
  margin: -6px 0 0;
  font-size: 12px;
  line-height: 1.6;
  color: #786454;
}
.account-dialog-body :deep(.account-form-error) {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: #b42318;
}
.account-dialog-body :deep(.account-submit) {
  margin-top: 4px;
  background: #df9462 !important;
  color: #fff !important;
  font-weight: 500;
  letter-spacing: 0.08em;
  text-transform: none;
}
.account-dialog-body :deep(.account-submit:hover) {
  background: #d38450 !important;
}
.account-dialog-body :deep(.account-footer) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 14px;
  font-size: 12px;
  color: #9b8674;
}
.account-dialog-body :deep(.account-link-btn) {
  padding: 2px 4px;
  border: 0;
  background: transparent;
  color: #b46e43;
  font-size: inherit;
  cursor: pointer;
}
.account-dialog-body :deep(.account-link-btn:hover:not(:disabled)) {
  color: #995830;
  text-decoration: underline;
}
.account-dialog-body :deep(.account-link-btn:disabled) {
  opacity: 0.5;
  cursor: default;
}
.account-dialog-body :deep(.account-link-btn:focus-visible) {
  outline: 2px solid #df9462;
  outline-offset: 2px;
  border-radius: 4px;
}
.account-dialog-body {
  transition: height 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
@media (max-width: 480px) {
  .account-dialog-card {
    padding: 20px 20px 22px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .account-dialog-body {
    transition: none;
  }
}
</style>
