import { computed, ref } from 'vue';
import type { ReaderSessionRes } from '~/shared/dto/session';
import { ReaderPasswordLoginReq } from '~/shared/dto/session';
import { EmailLoginReq, SendLoginCodeReq } from '~/shared/dto/web/email-login';
import { RegisterReq, VerifyRegisterEmailReq, RegisterCredentialRes } from '~/shared/dto/web/register';
import type { ApiResponse } from '~/shared/types/api';

type Request = (url: string, options?: { method?: 'GET' | 'POST' | 'DELETE'; body?: object }) => Promise<ApiResponse<unknown>>;
export function useReaderAuth(injectedRequest?: Request) {
	const request: Request = injectedRequest ?? ((url, options) => $fetch<ApiResponse<unknown>, string>(url, options));
	const reader = injectedRequest ? ref<ReaderSessionRes | null>(null) : useState<ReaderSessionRes | null>('reader-account', () => null);
	const busy = ref(false);
	const error = ref('');
	const initialized = ref(false);
	const registration = ref<{ email: string; credential: string; expiresAt: number } | null>(null);
	const resetRegistration = () => { registration.value = null; };
	const registrationVerified = computed(() => Boolean(registration.value && registration.value.expiresAt > now.value));
	const deadlines = ref({ login: 0, register: 0 });
	const now = ref(Date.now());
	const remaining = (kind: 'login' | 'register') => Math.max(0, Math.ceil((deadlines.value[kind] - now.value) / 1000));
	const loginSeconds = computed(() => remaining('login'));
	const registerSeconds = computed(() => remaining('register'));
	const tick = () => { now.value = Date.now(); };
	async function call(url: string, options?: Parameters<Request>[1]) {
		const response = await request(url, options);
		if (!response || response.code !== 0) throw new Error(response?.message || '请求失败，请稍后重试');
		return response.data;
	}
	function acceptReader(data: unknown) {
		if (!data || typeof data !== 'object' || !('accountType' in data) || data.accountType !== 'reader'
			|| !('id' in data) || typeof data.id !== 'number' || !('username' in data) || typeof data.username !== 'string') {
			throw new Error('读者会话无效，请重试');
		}
		reader.value = { id: data.id, username: data.username, accountType: 'reader' };
	}
	async function run(action: () => Promise<void>) {
		if (busy.value) return false;
		busy.value = true;
		error.value = '';
		try { await action(); return true; }
		catch (cause) {
			const validation = cause && typeof cause === 'object' && 'issues' in cause && Array.isArray(cause.issues) ? cause.issues[0]?.message : null;
			const response = cause && typeof cause === 'object' && 'data' in cause ? cause.data : null;
			error.value = validation || (response && typeof response === 'object' && 'message' in response && typeof response.message === 'string' ? response.message : cause instanceof Error ? cause.message : '请求失败，请稍后重试');
			return false;
		} finally { busy.value = false; }
	}
	async function initialize() {
		if (busy.value) return;
		busy.value = true;
		try { acceptReader(await call('/api/web/session')); }
		catch { reader.value = null; }
		finally { initialized.value = true; busy.value = false; }
	}
	function login(mode: 'password' | 'email', input: object) {
		return run(async () => {
			const body = mode === 'password' ? ReaderPasswordLoginReq.parse(input) : EmailLoginReq.parse(input);
			acceptReader(await call(mode === 'password' ? '/api/web/session/password' : '/api/web/session', { method: 'POST', body }));
		});
	}
	function verifyRegistration(input: object) {
		return run(async () => {
			resetRegistration();
			const body = VerifyRegisterEmailReq.parse(input);
			const result = RegisterCredentialRes.parse(await call('/api/web/register/verify', { method: 'POST', body }));
			registration.value = { email: body.email, credential: result.credential, expiresAt: Date.now() + result.expiresIn * 1000 };
		});
	}
	function register(input: object, confirmation: string) {
		return run(async () => {
			if (!registration.value || registration.value.expiresAt <= Date.now()) {
				resetRegistration();
				throw new Error('邮箱验证已过期，请重新验证');
			}
			const body = RegisterReq.parse({ ...input, email: registration.value.email, credential: registration.value.credential });
			if (body.password !== confirmation) throw new Error('两次输入的密码不一致');
			acceptReader(await call('/api/web/register', { method: 'POST', body }));
			resetRegistration();
		});
	}
	function sendCode(kind: 'login' | 'register', email: string) {
		tick();
		if (remaining(kind)) return Promise.resolve(false);
		return run(async () => {
			const body = SendLoginCodeReq.parse({ email });
			await call(kind === 'login' ? '/api/web/session/code' : '/api/web/register/code', { method: 'POST', body });
			deadlines.value[kind] = Date.now() + 60_000;
			tick();
		});
	}
	const logout = () => run(async () => { await call('/api/web/session', { method: 'DELETE' }); reader.value = null; });
	return { reader, busy, error, initialized, loginSeconds, registerSeconds, tick, initialize, login, register, verifyRegistration, registrationVerified, resetRegistration, sendCode, logout };
}
