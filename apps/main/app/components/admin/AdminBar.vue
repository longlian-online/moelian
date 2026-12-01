<script setup lang="ts">
import type { UpdatePasswordReq } from '#shared/dto/admin/user';

const { $tip } = useNuxtApp();
// 通过动态绑定传入外链，避开 vue-tsc@3.3.14 将组件静态属性中的 // 误改写为块注释的缺陷。
const COLLABORATION_URL = 'https://oa.longlian.online/';
const activeTab = ref('admin');
const auth = useAuthStore();
const router = useRouter();
const logout = async () => {
  await auth.logout();
  await router.push('/login');
  $tip('已登出', { color: 'info' });
};

const passwordDialog = ref(false);
const newPassword = ref('');
const confirmPassword = ref('');

const showNewPassword = ref(false);
const showConfirmPassword = ref(false);

const passwordRegex = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/;

const passwordRules = [
  (v: string) => !!v || '密码不能为空',
  (v: string) => v.length >= 6 || '密码至少6位',
  (v: string) => passwordRegex.test(v) || '密码必须包含大小写字母和数字',
];

const confirmPasswordRules = [
  (v: string) => !!v || '请确认密码',
  (v: string) => v === newPassword.value || '两次输入的密码不一致',
];

const isPasswordValid = computed(
  () =>
    newPassword.value &&
    newPassword.value.length >= 6 &&
    passwordRegex.test(newPassword.value) &&
    newPassword.value === confirmPassword.value,
);

const openPasswordDialog = () => {
  newPassword.value = '';
  confirmPassword.value = '';
  showNewPassword.value = false;
  showConfirmPassword.value = false;
  passwordDialog.value = true;
};

const changePassword = async () => {
  if (!isPasswordValid.value) {
    $tip('请检查密码输入是否符合要求。', {
      color: 'error',
      icon: 'mdi-alert-circle',
    });
    return;
  }

  try {
    const { data, error } = await useApiFetch<UpdatePasswordReq>('/api/admin/me/password', {
      method: 'PATCH',

      body: {
        newPassword: newPassword.value,
      },
    });
    if (error.value || data.value?.code !== 0) return;
    $tip('密码修改成功！');
    passwordDialog.value = false;
  } catch (error: unknown) {
    const errorMessage =
      typeof error === 'object' &&
      error !== null &&
      'data' in error &&
      typeof error.data === 'object' &&
      error.data !== null &&
      'message' in error.data &&
      typeof error.data.message === 'string'
        ? error.data.message
        : error instanceof Error
          ? error.message
          : '服务器错误';
    $tip(`修改密码失败: ${errorMessage}`, {
      color: 'error',
      icon: 'mdi-alert-circle',
    });
  }
};
</script>

<template>
  <v-app-bar class="admin-bar" color="#e5e7eb">
    <v-container class="d-flex align-center py-0" style="max-width: 1200px">
      <v-tabs
        v-model="activeTab"
        background-color="transparent"
        color="#996866"
        slider-color="#c68d85"
        class="flex-grow-1"
        style="min-width: 0"
      >
        <v-tab value="home" to="/">
          <v-img :src="publicAssets.logo" class="mx-2" width="100" height="64" />
        </v-tab>
        <v-tab
          class="admin-bar-tab"
          value="admin"
          to="/admin"
          prepend-icon="mdi-monitor-dashboard"
          stacked
        >
          管理端
        </v-tab>
        <v-tab
          class="admin-bar-tab"
          value="collaboration"
          :href="COLLABORATION_URL"
          target="_blank"
          rel="noopener noreferrer"
          prepend-icon="mdi-account-group"
          stacked
        >
          白箱
        </v-tab>
      </v-tabs>
      <v-spacer />

      <template v-if="auth.isLoggedIn">
        <v-menu min-width="200px" open-on-hover :close-on-content-click="false">
          <template #activator="{ props }">
            <v-btn icon v-bind="props">
              <v-avatar :image="auth.user?.avatar" />
            </v-btn>
          </template>

          <v-card>
            <v-card-text>
              <div class="text-center">
                <v-avatar :image="auth.user?.avatar" />
                <p class="text-caption mt-1">
                  {{ auth.user?.nickname }}
                </p>
                <v-divider class="my-3" />
                <v-btn
                  prepend-icon="mdi-key-change"
                  variant="text"
                  color="info"
                  @click="openPasswordDialog"
                  >修改密码</v-btn
                >
                <v-divider class="my-3" />
                <v-btn prepend-icon="mdi-logout" color="error" variant="text" @click="logout"
                  >登出</v-btn
                >
              </div>
            </v-card-text>
          </v-card>
        </v-menu>
      </template>
      <template v-else>
        <v-list-item link title="登录" to="/login" prepend-icon="mdi-login" />
      </template>

      <v-dialog v-model="passwordDialog" max-width="400">
        <v-card>
          <v-card-title class="headline">修改密码</v-card-title>
          <v-card-text>
            <v-text-field
              v-model="newPassword"
              label="新密码"
              :type="showNewPassword ? 'text' : 'password'"
              :rules="passwordRules"
              required
              :append-inner-icon="showNewPassword ? 'mdi-eye-off' : 'mdi-eye'"
              @click:append-inner="showNewPassword = !showNewPassword"
            />

            <v-text-field
              v-model="confirmPassword"
              label="确认新密码"
              :type="showConfirmPassword ? 'text' : 'password'"
              :rules="confirmPasswordRules"
              required
              :append-inner-icon="showConfirmPassword ? 'mdi-eye-off' : 'mdi-eye'"
              @click:append-inner="showConfirmPassword = !showConfirmPassword"
            />
          </v-card-text>
          <v-card-actions>
            <v-spacer />
            <v-btn color="grey" variant="text" @click="passwordDialog = false">取消</v-btn>
            <v-btn
              color="primary"
              variant="flat"
              :disabled="!isPasswordValid"
              @click="changePassword"
            >
              确认修改
            </v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>
    </v-container>
  </v-app-bar>
</template>

<style scoped>
.admin-bar {
  border-bottom: 1px solid #d1d5db;
  box-shadow: 0 3px 12px rgb(106 77 51 / 5%) !important;
  color: #6f5949;
}
.admin-bar-tab {
  color: #6f5949;
}
.admin-bar-tab.v-tab--selected {
  background: #f5e7e2;
}
</style>
