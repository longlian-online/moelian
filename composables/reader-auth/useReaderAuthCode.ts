import { computed, ref } from 'vue';
import { SendLoginCodeReq } from '~/shared/dto/web/email-login';
import type { ReaderAuthContext } from './useReaderAuthRequest';

type CodeKind = 'login' | 'register' | 'reset';
const codeUrls = { login: '/api/web/session/code', register: '/api/web/register/code', reset: '/api/web/password-reset/code' };

export function useReaderAuthCode(auth: ReaderAuthContext) {
	const deadlines = ref({ login: 0, register: 0, reset: 0 });
	const now = ref(Date.now());
	const remaining = (kind: CodeKind) => Math.max(0, Math.ceil((deadlines.value[kind] - now.value) / 1000));
	const tick = () => { now.value = Date.now(); };

	function sendCode(kind: CodeKind, email: string) {
		tick();
		if (remaining(kind)) return Promise.resolve(false);
		return auth.run(async () => {
			const body = SendLoginCodeReq.parse({ email });
			await auth.call(codeUrls[kind], { method: 'POST', body });
			deadlines.value[kind] = Date.now() + 60_000;
			tick();
		});
	}

	return {
		now,
		tick,
		sendCode,
		loginSeconds: computed(() => remaining('login')),
		registerSeconds: computed(() => remaining('register')),
		resetSeconds: computed(() => remaining('reset')),
	};
}
