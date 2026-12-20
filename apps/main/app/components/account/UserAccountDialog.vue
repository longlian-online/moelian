<script setup lang="ts">
import type { UserProfile } from '@moelian/contracts/user';
import type { UserAccountDialogView } from '~/stores/user-account-dialog';

defineOptions({ name: 'UserAccountDialog' });

const dialogStore = useUserAccountDialogStore();
const { open, view } = storeToRefs(dialogStore);
const { closeDialog, restoreFocus } = dialogStore;
const { user } = storeToRefs(useUserAuthStore());
const { themeConfig } = useSiteTheme();
const showTip = useTip();

const titleId = useId();
const submitting = ref(false);
const contentMounted = ref(false);
const loginAccount = ref('');

const SIGNED_IN_VIEWS = new Set<UserAccountDialogView>(['profile', 'avatar', 'change', 'delete']);
const VIEW_TITLES: Record<UserAccountDialogView, string> = {
  login: '登录',
  register: '注册',
  reset: '重置密码',
  profile: '修改昵称',
  avatar: '更换头像',
  change: '修改密码',
  delete: '注销账号',
};

const viewTitle = computed(() => VIEW_TITLES[view.value]);

const canBackToLogin = computed(() => view.value === 'register' || view.value === 'reset');

watch(
  open,
  (isOpen) => {
    if (isOpen) {
      contentMounted.value = true;
    }
  },
  { immediate: true },
);

watch([user, submitting], ([profile, busy], [previous]) => {
  if (busy || !open.value) return;
  if (profile && (!SIGNED_IN_VIEWS.has(view.value) || profile.id !== previous?.id)) {
    closeDialog();
    return;
  }
  if (!profile && SIGNED_IN_VIEWS.has(view.value)) {
    view.value = 'login';
    showTip('登录已失效，请重新登录', { color: 'warning' });
  }
});

const handleAfterLeave = () => {
  contentMounted.value = false;
  loginAccount.value = '';
  view.value = 'login';
  restoreFocus();
};

const handleAuthenticated = () => {
  closeDialog();
  showTip('登录成功', { color: 'success' });
};

const handleRegistered = (profile: UserProfile) => {
  loginAccount.value = profile.email;
  view.value = 'login';
  showTip('注册成功，请登录', { color: 'success' });
};

const handlePasswordSaved = (account: string) => {
  loginAccount.value = account;
  view.value = 'login';
  showTip('密码已更新，请重新登录', { color: 'success' });
};

const handleProfileSaved = () => {
  closeDialog();
  showTip('昵称已更新', { color: 'success' });
};

const handleAccountDeleted = () => {
  closeDialog();
  showTip('账号已注销', { color: 'info' });
};
</script>

<template>
  <VDialog
    v-model="open"
    max-width="420"
    :persistent="submitting"
    scrollable
    theme="light"
    :aria-labelledby="titleId"
    @after-leave="handleAfterLeave"
  >
    <VCard class="account-dialog-card" theme="light" rounded="xl" :elevation="0">
      <div class="account-dialog-header">
        <div class="account-dialog-top">
          <VBtn
            v-if="canBackToLogin"
            icon="mdi:arrow-left"
            variant="text"
            size="small"
            color="#8b7561"
            aria-label="返回登录"
            :disabled="submitting"
            @click="view = 'login'"
          />
          <span v-else aria-hidden="true" />
          <img
            :src="themeConfig.logo"
            class="account-dialog-logo"
            width="156"
            height="52"
            alt="moelian"
          />
          <VBtn
            icon="mdi:close"
            variant="text"
            size="small"
            color="#8b7561"
            aria-label="关闭弹窗"
            :disabled="submitting"
            @click="closeDialog"
          />
        </div>
        <h2 :id="titleId" class="account-dialog-title">{{ viewTitle }}</h2>
      </div>

      <div v-if="contentMounted" class="account-dialog-body">
        <template v-if="view === 'login'">
          <UserLoginForm
            v-model:busy="submitting"
            :initial-account="loginAccount"
            @authenticated="handleAuthenticated"
          />
          <div class="account-footer">
            <button
              type="button"
              class="account-link-btn"
              :disabled="submitting"
              @click="view = 'reset'"
            >
              忘记密码
            </button>
            <span>
              没有账号？<button
                type="button"
                class="account-link-btn"
                :disabled="submitting"
                @click="view = 'register'"
              >
                注册
              </button>
            </span>
          </div>
        </template>

        <UserRegisterForm
          v-else-if="view === 'register'"
          v-model:busy="submitting"
          @registered="handleRegistered"
        />

        <UserPasswordForm
          v-else-if="view === 'reset'"
          v-model:busy="submitting"
          mode="reset"
          @done="handlePasswordSaved"
        />

        <UserProfileForm
          v-else-if="view === 'profile'"
          v-model:busy="submitting"
          @saved="handleProfileSaved"
        />

        <LazyUserAvatarEditor
          v-else-if="view === 'avatar' && user"
          :key="user.id"
          v-model:busy="submitting"
          :profile="user"
          @done="closeDialog"
        />

        <UserPasswordForm
          v-else-if="view === 'change'"
          v-model:busy="submitting"
          mode="change"
          @done="handlePasswordSaved"
        />

        <UserDeleteAccountForm
          v-else-if="view === 'delete'"
          v-model:busy="submitting"
          @deleted="handleAccountDeleted"
        />
      </div>
    </VCard>
  </VDialog>
</template>

<style scoped>
.account-dialog-card {
  width: 100%;
  max-height: calc(100svh - 48px);
  overflow-y: auto;
  scrollbar-gutter: stable;
  overscroll-behavior: contain;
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
.account-dialog-body :deep(.v-field) {
  background: #fff;
  color: #3f3128;
}
.account-dialog-body :deep(.v-field__prepend-inner > .v-icon) {
  color: #8b7561;
  opacity: 0.9;
}
.account-dialog-body :deep(.v-field--focused .v-field__prepend-inner > .v-icon) {
  color: #c47c4e;
  opacity: 1;
}
.account-dialog-body :deep(input:-webkit-autofill),
.account-dialog-body :deep(input:-webkit-autofill:hover),
.account-dialog-body :deep(input:-webkit-autofill:focus) {
  -webkit-box-shadow: 0 0 0 1000px #fff inset;
  box-shadow: 0 0 0 1000px #fff inset;
  -webkit-text-fill-color: #3f3128;
  caret-color: #3f3128;
  border-radius: 6px;
}
.account-dialog-body :deep(.v-field:not(.v-field--error) .v-field__outline) {
  --v-field-border-opacity: 0.28;
  color: #b49a83;
}
.account-dialog-body :deep(.v-field--focused:not(.v-field--error) .v-field__outline) {
  --v-field-border-opacity: 0.95;
  color: #c47c4e;
}
.account-dialog-body :deep(.v-field-label) {
  color: #786454;
}
.account-dialog-body :deep(.v-field--focused:not(.v-field--error) .v-field-label) {
  color: #c47c4e;
}
.account-dialog-body :deep(.account-code-row) {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}
.account-dialog-body :deep(.account-code-row .v-text-field) {
  min-width: 0;
}
.account-dialog-body :deep(.account-form-error) {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: #b42318;
}
.account-dialog-body :deep(.account-submit) {
  margin-top: 4px;
  color: #fff;
  font-weight: 500;
  letter-spacing: 0.08em;
  text-transform: none;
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
  outline: 2px solid #b78079;
  outline-offset: 2px;
  border-radius: 4px;
}
@media (max-width: 480px) {
  .account-dialog-card {
    padding: 20px 20px 22px;
  }
}
</style>
