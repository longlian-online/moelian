import { computed, ref, type Ref } from 'vue';
import { RegisterReq, VerifyRegisterEmailReq, RegisterCredentialRes } from '~/shared/dto/web/register';
import type { ReaderAuthContext } from './useReaderAuthRequest';
import type { ReaderSessionChange } from './useReaderAuthSession';

type Registration = { email: string; credential: string; expiresAt: number };

function registrationBody(registration: Ref<Registration | null>, input: object, confirmation: string) {
	if (!registration.value || registration.value.expiresAt <= Date.now()) {
		registration.value = null;
		throw new Error('邮箱验证已过期，请重新验证');
	}
	const body = RegisterReq.parse({ ...input, email: registration.value.email, credential: registration.value.credential });
	if (body.password !== confirmation) throw new Error('两次输入的密码不一致');
	return body;
}

export function useReaderAuthRegistration(auth: ReaderAuthContext, changeSession: ReaderSessionChange, now: Ref<number>) {
	const registration = ref<Registration | null>(null);
	const resetRegistration = () => { registration.value = null; };
	const registrationVerified = computed(() => Boolean(registration.value && registration.value.expiresAt > now.value));

	function verifyRegistration(input: object) {
		return auth.run(async () => {
			resetRegistration();
			const body = VerifyRegisterEmailReq.parse(input);
			const result = RegisterCredentialRes.parse(await auth.call('/api/web/register/verify', { method: 'POST', body }));
			registration.value = {
				email: body.email,
				credential: result.credential,
				expiresAt: Date.now() + result.expiresIn * 1000,
			};
		});
	}

	function register(input: object, confirmation: string) {
		return auth.run(async () => {
			const body = registrationBody(registration, input, confirmation);
			await changeSession('/api/web/register', { method: 'POST', body });
			resetRegistration();
		});
	}

	return { register, verifyRegistration, registrationVerified, resetRegistration };
}
