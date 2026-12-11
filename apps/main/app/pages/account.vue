<script setup lang="ts">
import type { UserAuthResponse, UserProfile } from '@moelian/contracts/user';

defineOptions({ name: 'UserAccountPage' });
const route = useRoute();
const { user, accept, logout } = useUserAuth();
const { $tip } = useNuxtApp();
const mode = ref<'login' | 'register'>(route.query.mode === 'register' ? 'register' : 'login');
const loginIdentifier = ref('');
const submitting = ref(false);
const signingOut = ref(false);
useHead(() => ({
  title: `${user.value ? '我的账号' : mode.value === 'login' ? '登录' : '注册'} - moelian`,
  meta: [{ name: 'robots', content: 'noindex, nofollow' }],
}));
const authenticated = async (auth: UserAuthResponse) => {
  accept(auth);
  $tip('登录成功', { color: 'success' });
  await navigateTo(userReturnPath(route.query.redirect));
};
const registered = (profile: UserProfile) => {
  loginIdentifier.value = profile.username;
  mode.value = 'login';
  $tip('注册成功，请登录', { color: 'success' });
};
const signOut = async () => {
  if (signingOut.value) return;
  signingOut.value = true;
  try {
    await logout();
    $tip('已退出登录', { color: 'success' });
  } catch (error: unknown) {
    $tip(userErrorMessage(error), { color: 'error' });
  } finally {
    signingOut.value = false;
  }
};
</script>

<template>
  <section class="user-account-page">
    <div class="user-account-wrap">
      <NuxtLink to="/manga" class="user-back-link"
        ><v-icon icon="mdi-arrow-left" size="18" /> 返回书库</NuxtLink
      >
      <v-sheet class="user-account-panel" rounded="xl" border>
        <template v-if="user">
          <v-icon icon="mdi-account-circle-outline" size="48" color="#996866" />
          <h1>{{ user.username }}</h1>
          <p class="user-intro">你已登录 moelian。</p>
          <v-btn
            :to="userReturnPath(route.query.redirect)"
            color="#996866"
            rounded="lg"
            block
            size="large"
            >继续浏览</v-btn
          >
          <v-btn
            variant="text"
            color="#996866"
            rounded="lg"
            block
            :loading="signingOut"
            @click="signOut"
            >退出登录</v-btn
          >
        </template>
        <template v-else>
          <h1>{{ mode === 'login' ? '用户登录' : '注册用户账号' }}</h1>
          <p v-if="mode === 'register'" class="user-intro">注册需要验证邮箱。</p>
          <div class="user-mode-switch" aria-label="账号操作">
            <button
              type="button"
              :aria-pressed="mode === 'login'"
              :class="{ active: mode === 'login' }"
              :disabled="submitting"
              @click="mode = 'login'"
            >
              登录
            </button>
            <button
              type="button"
              :aria-pressed="mode === 'register'"
              :class="{ active: mode === 'register' }"
              :disabled="submitting"
              @click="mode = 'register'"
            >
              注册
            </button>
          </div>
          <UserLoginForm
            v-show="mode === 'login'"
            v-model:busy="submitting"
            :initial-identifier="loginIdentifier"
            @authenticated="authenticated($event)"
          />
          <UserRegisterForm
            v-show="mode === 'register'"
            v-model:busy="submitting"
            @registered="registered($event)"
          />
        </template>
      </v-sheet>
    </div>
  </section>
</template>

<style scoped>
.user-account-page {
  min-height: calc(100svh - 180px);
  background: #fdfaf8;
  color: #48392f;
  padding: 40px 20px 64px;
}
.user-account-wrap {
  width: 100%;
  max-width: 460px;
  margin-inline: auto;
}
.user-back-link {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  margin-bottom: 16px;
  color: #786454;
  text-decoration: none;
  font-size: 14px;
}
.user-back-link:hover {
  color: #996866;
}
.user-account-panel {
  padding: 32px;
  background: #fffaf1;
  border-color: #e7d8c7;
  color: inherit;
}
.user-account-panel h1 {
  font-size: 28px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.user-intro {
  color: #786454;
  margin: 8px 0 24px;
  line-height: 1.7;
  font-size: 14px;
}
.user-mode-switch {
  display: flex;
  background: #f3e9df;
  padding: 4px;
  border-radius: 12px;
  margin-block: 20px;
}
.user-mode-switch button {
  flex: 1;
  min-height: 44px;
  border-radius: 9px;
  color: #786454;
  font-size: 15px;
  transition:
    background-color 150ms,
    color 150ms;
}
.user-mode-switch button.active {
  background: #fffdfa;
  color: #996866;
  font-weight: 700;
}
.user-mode-switch button:focus-visible,
.user-back-link:focus-visible {
  outline: 2px solid #996866;
  outline-offset: 3px;
}
:deep(.user-form) {
  display: grid;
  gap: 20px;
}
:deep(.user-form .v-field) {
  background: #fffdfa;
  color: #48392f;
}
:deep(.user-form .v-field:not(.v-field--error) .v-field__outline) {
  color: #996866;
  --v-field-border-opacity: 0.4;
}
:deep(.user-form .v-btn) {
  text-transform: none;
  letter-spacing: normal;
}
:deep(.user-code-row) {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}
:deep(.user-code-row .v-text-field) {
  min-width: 0;
}
:deep(.user-form-note) {
  color: #786454;
  font-size: 13px;
  line-height: 1.6;
  margin-top: -12px;
}
:deep(.user-form-error) {
  color: #b42318;
  font-size: 14px;
  line-height: 1.6;
}
@media (max-width: 600px) {
  .user-account-page {
    padding: 16px 16px 40px;
  }
  .user-account-panel {
    padding: 24px 20px;
  }
  .user-account-panel h1 {
    font-size: 24px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .user-mode-switch button {
    transition: none;
  }
}
</style>
