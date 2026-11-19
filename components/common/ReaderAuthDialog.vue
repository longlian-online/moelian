<template>
	<div class="reader-account">
		<v-menu v-if="reader" v-model="menuOpen" :close-on-content-click="false" :persistent="busy" location="bottom end" :max-width="280">
			<template #activator="{ props }">
				<v-btn v-bind="props" class="reader-account__button" variant="tonal" :disabled="busy" :aria-label="`账号：${reader.username}，打开账号菜单`">
					<span class="reader-account__initial" aria-hidden="true">{{ reader.username.slice(0, 1).toUpperCase() }}</span>
				</v-btn>
			</template>
			<v-list class="reader-account-menu" theme="light" aria-label="账号菜单">
				<v-list-item title="阅读记录" to="/history" @click="menuOpen = false" />
				<v-list-item title="收藏" to="/favorites" @click="menuOpen = false" />
				<v-list-item>
					<v-btn variant="text" prepend-icon="mdi-logout" :disabled="busy" :loading="busy" @click="handleLogout">退出登录</v-btn>
				</v-list-item>
				<v-list-item v-if="error">
					<v-alert type="error" density="compact" role="alert">{{ error }}</v-alert>
				</v-list-item>
			</v-list>
		</v-menu>
		<v-btn v-else class="reader-account__button" variant="tonal" aria-label="登录" aria-haspopup="dialog" :aria-expanded="open" :disabled="!initialized || busy" @click="open = true">
			<span class="reader-account__label" aria-hidden="true">登录</span>
		</v-btn>
	</div>
	<v-dialog v-model="open" max-width="460" :persistent="busy" aria-labelledby="reader-auth-title">
		<v-card rounded="lg" class="reader-auth-card" theme="light">
			<v-card-title class="d-flex align-center justify-space-between">
				<h2 id="reader-auth-title" class="text-h6">{{ tab === 'login' ? '登录' : '注册账号' }}</h2>
				<v-btn icon="mdi-close" variant="text" aria-label="关闭登录注册弹窗" :disabled="busy" @click="open = false" />
			</v-card-title>
			<v-card-text>
				<div class="reader-auth-art" aria-hidden="true">
					<img src="/bookmarks/art-12.webp" alt="" width="180" height="180" />
				</div>
				<v-btn-toggle v-if="tab === 'login'" v-model="mode" mandatory divided class="mb-4" :disabled="busy">
					<v-btn value="password">用户名密码</v-btn><v-btn value="email">邮箱验证码</v-btn>
				</v-btn-toggle>
				<v-form :disabled="busy" @submit.prevent="submit">
					<p v-if="tab === 'register'" class="text-body-2 mb-4">{{ registrationVerified ? '第2步：设置用户名和密码' : '第1步：验证邮箱' }}</p>
					<v-text-field v-if="tab === 'register' ? registrationVerified : mode === 'password'" v-model="username" label="用户名" autocomplete="username" variant="outlined" :maxlength="tab === 'register' ? 12 : 18" :hint="tab === 'register' ? '3–12位字母、数字或下划线，可纯数字，区分大小写' : undefined" persistent-hint />
					<template v-if="tab === 'register' ? !registrationVerified : mode === 'email'">
						<v-text-field v-model="email" label="邮箱" type="email" autocomplete="email" variant="outlined" />
						<div class="d-flex align-start ga-2">
							<v-text-field v-model="code" label="6位验证码" inputmode="numeric" autocomplete="one-time-code" maxlength="6" variant="outlined" />
							<v-btn class="mt-2" variant="tonal" :disabled="busy || seconds > 0" @click="sendCode(tab, email)">{{ seconds > 0 ? `${seconds}秒后重发` : '发送验证码' }}</v-btn>
						</div>
					</template>
					<template v-if="tab === 'register' ? registrationVerified : mode === 'password'">
						<v-text-field v-model="password" label="密码" type="password" :autocomplete="tab === 'register' ? 'new-password' : 'current-password'" variant="outlined" maxlength="64" :hint="tab === 'register' ? '8–64位，包含字母和数字，不含空白字符' : undefined" persistent-hint />
						<v-text-field v-if="tab === 'register'" v-model="confirmation" class="mt-2" label="确认密码" type="password" autocomplete="new-password" variant="outlined" maxlength="64" />
					</template>
					<v-alert v-if="error" type="error" variant="tonal" class="mb-4" role="alert">{{ error }}</v-alert>
					<v-btn type="submit" color="primary" block :loading="busy" :disabled="busy">{{ tab === 'login' ? '登录' : registrationVerified ? '注册并登录' : '验证邮箱并继续' }}</v-btn>
					<v-btn v-if="tab === 'register' && registrationVerified" variant="text" block class="mt-2" :disabled="busy" @click="resetRegistration">更换邮箱 / 重新验证</v-btn>
				</v-form>
				<div class="d-flex justify-start mt-4">
					<v-btn type="button" variant="text" :disabled="busy" @click="tab = tab === 'login' ? 'register' : 'login'">{{ tab === 'login' ? '注册账号' : '返回登录' }}</v-btn>
				</div>
			</v-card-text>
		</v-card>
	</v-dialog>
</template>

<script setup lang="ts">
import { useReaderAuth } from '~/composables/useReaderAuth';
const { reader, busy, error, initialized, loginSeconds, registerSeconds, tick, initialize, login, register, verifyRegistration, registrationVerified, resetRegistration, sendCode, logout } = useReaderAuth();
const emit = defineEmits<{ 'active-change': [active: boolean] }>();
const open = ref(false);
const menuOpen = ref(false);
watch([open, menuOpen], () => emit('active-change', open.value || menuOpen.value));
async function handleLogout() {
	if (await logout()) menuOpen.value = false;
}
const tab = ref<'login' | 'register'>('login');
const mode = ref<'password' | 'email'>('password');
const username = ref('');
const email = ref('');
const code = ref('');
const password = ref('');
const confirmation = ref('');
const seconds = computed(() => tab.value === 'login' ? loginSeconds.value : registerSeconds.value);
watch(open, (value) => {
	if (value) tab.value = 'login';
});
watch([tab, mode, open], () => {
	resetRegistration();
	error.value = '';
	password.value = '';
	confirmation.value = '';
	code.value = '';
});
async function submit() {
	if (tab.value === 'register' && !registrationVerified.value) {
		await verifyRegistration({ email: email.value, code: code.value });
		return;
	}
	const success = tab.value === 'register'
		? await register({ username: username.value, password: password.value }, confirmation.value)
		: await login(mode.value, mode.value === 'password' ? { username: username.value, password: password.value } : { email: email.value, code: code.value });
	if (success) open.value = false;
}
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
	initialize();
	timer = setInterval(tick, 250);
});
onUnmounted(() => { if (timer) clearInterval(timer); });
</script>

<style scoped>
.reader-account-menu {
	background: #fffaf1;
	color: #6f5949;
	border: 1px solid #dfc9b9;
}
.reader-account-menu :deep(.v-list-item) {
	color: #6f5949;
}
.reader-account-menu :deep(.v-list-item:hover),
.reader-account-menu :deep(.v-list-item:focus-visible),
.reader-account-menu :deep(.v-list-item--active) {
	background: #eadbca;
	color: #795b49;
}
.reader-account-menu :deep(.v-list-item__overlay) {
	background: #795b49;
}
.reader-account-menu :deep(.v-btn) {
	color: #795b49;
}
.reader-auth-card {
	background: #fffaf1;
	color: #6f5949;
	border: 1px solid #dfc9b9;
}
.reader-auth-art {
	display: flex;
	justify-content: center;
	margin: 0 0 20px;
}
.reader-auth-art img {
	display: block;
	width: clamp(100px, 24vw, 150px);
	height: auto;
	object-fit: contain;
}
.reader-auth-card :deep(.v-field) {
	color: #6f5949;
	--v-theme-primary: 121, 91, 73;
}
.reader-auth-card :deep(.v-btn-toggle) {
	background: #f7f0e5;
	color: #795b49;
}
.reader-auth-card :deep(.v-btn-toggle .v-btn--active) {
	background: #eadbca;
}
.reader-auth-card :deep(.v-btn.bg-primary) {
	background: #795b49 !important;
	color: #fffaf1 !important;
}
.reader-auth-card :deep(.v-btn:focus-visible) {
	outline: 2px solid #795b49;
	outline-offset: 2px;
}
.reader-account {
	flex: 0 0 44px;
	width: 44px;
	height: 44px;
}
.reader-account__button {
	width: 44px;
	min-width: 44px;
	max-width: 44px;
	height: 44px;
	padding: 0;
	border: 1px solid #dfc9b9;
	border-radius: 50%;
	background: #f7e9de;
	color: #795b49;
	letter-spacing: 0;
	text-transform: none;
}
.reader-account__button:focus-visible {
	outline: 2px solid #b78079;
	outline-offset: 2px;
}
.reader-account__label {
	font-size: 11px;
	line-height: 14px;
	text-align: center;
}
.reader-account__initial {
	font-size: 18px;
	font-weight: 600;
}
</style>
