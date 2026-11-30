<script setup lang="ts">
defineOptions({
  name: 'AdminLoginPage',
});

const logo = publicAssets.logo;
const usernameId = useId();
const passwordId = useId();
definePageMeta({
  layout: 'admin',
});

const { $tip } = useNuxtApp();
const router = useRouter();
const authStore = useAuthStore();

const username = ref('');
const password = ref('');
const visible = ref(false);
const pending = ref(false);
const enteringAdmin = ref(false);

const login = async () => {
  if (!username.value || !password.value) {
    $tip('账号和密码不能为空！', {
      color: 'error',
      icon: 'mdi-alert-circle',
    });
    return;
  }

  pending.value = true;
  try {
    if (await authStore.login(username.value, password.value)) {
      enteringAdmin.value = true;
      $tip(`登录成功！欢迎回来，${authStore.user?.nickname}`);
      await router.push('/admin');
    }
  } finally {
    enteringAdmin.value = false;
    pending.value = false;
  }
};

useHead({
  title: '登录 - 后台管理',
});
</script>

<template>
  <div class="login-page">
    <v-overlay :model-value="enteringAdmin" class="align-center justify-center" persistent>
      <div class="d-flex flex-column align-center ga-3 text-white" role="status">
        <v-progress-circular indeterminate />
        正在进入管理端…
      </div>
    </v-overlay>

    <v-card class="login-card mx-auto" max-width="420" rounded="xl" :elevation="0">
      <div class="login-header">
        <img :src="logo" class="login-logo" width="156" height="52" alt="moelian" />
      </div>

      <form class="login-form" @submit.prevent="login">
        <div class="login-field">
          <label class="login-label" :for="usernameId">账号</label>
          <v-text-field
            :id="usernameId"
            v-model="username"
            density="comfortable"
            placeholder="请输入用户名"
            prepend-inner-icon="mdi-account-outline"
            variant="outlined"
            rounded="lg"
            autocomplete="username"
            hide-details="auto"
          />
        </div>

        <div class="login-field">
          <label class="login-label" :for="passwordId">密码</label>
          <v-text-field
            :id="passwordId"
            v-model="password"
            :append-inner-icon="visible ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
            :type="visible ? 'text' : 'password'"
            density="comfortable"
            placeholder="请输入密码"
            prepend-inner-icon="mdi-lock-outline"
            variant="outlined"
            rounded="lg"
            autocomplete="current-password"
            hide-details="auto"
            @click:append-inner="visible = !visible"
          />
        </div>

        <v-btn
          type="submit"
          class="login-submit"
          size="large"
          rounded="lg"
          :elevation="0"
          block
          :disabled="pending || enteringAdmin"
        >
          <v-progress-circular v-if="pending" indeterminate size="20" width="2" class="mr-2" />
          登录
        </v-btn>

        <p class="login-hint">忘记密码请联系管理员重置</p>
      </form>
    </v-card>
  </div>
</template>

<style scoped>
.login-page {
  min-height: calc(100vh - 220px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 40px 16px;
}
.login-card {
  width: 100%;
  padding: 36px 32px 28px;
  background: #fffcf6;
  border: 1px solid #e7d8c7;
  box-shadow: 0 10px 28px rgb(106 77 51 / 7%);
}
.login-header {
  display: flex;
  justify-content: center;
  padding-bottom: 24px;
  margin-bottom: 24px;
  border-bottom: 1px solid #efe4d6;
}
.login-logo {
  display: block;
  width: 156px;
  height: 52px;
  object-fit: contain;
}
.login-form {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.login-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.login-label {
  font-size: 13px;
  font-weight: 500;
  color: #655043;
}
.login-field :deep(.v-field) {
  background: #fff;
  overflow: hidden;
}
.login-field :deep(input:-webkit-autofill),
.login-field :deep(input:-webkit-autofill:hover),
.login-field :deep(input:-webkit-autofill:focus) {
  -webkit-box-shadow: 0 0 0 1000px #fff inset;
  box-shadow: 0 0 0 1000px #fff inset;
  -webkit-text-fill-color: #3f3128;
  caret-color: #3f3128;
}
.login-field :deep(.v-field__outline) {
  --v-field-border-opacity: 0.24;
  color: #b49a83;
}
.login-submit {
  margin-top: 6px;
  background: #df9462 !important;
  color: #fff !important;
  font-weight: 500;
  letter-spacing: 0.08em;
}
.login-submit:hover {
  background: #d38450 !important;
}
.login-hint {
  margin: 0;
  text-align: center;
  font-size: 12px;
  color: #9b8674;
}
@media (max-width: 480px) {
  .login-card {
    padding: 28px 20px 24px;
  }
}
</style>
