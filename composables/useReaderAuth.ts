import { useReaderAuthRequest, type ReaderAuthRequest } from './reader-auth/useReaderAuthRequest';
import { useReaderAuthSession } from './reader-auth/useReaderAuthSession';
import { useReaderAuthCode } from './reader-auth/useReaderAuthCode';
import { useReaderAuthRegistration } from './reader-auth/useReaderAuthRegistration';
import { useReaderAuthReset } from './reader-auth/useReaderAuthReset';

export function useReaderAuth(injectedRequest?: ReaderAuthRequest) {
	const auth = useReaderAuthRequest(injectedRequest);
	const session = useReaderAuthSession(auth, !injectedRequest);
	const code = useReaderAuthCode(auth);
	const registration = useReaderAuthRegistration(auth, session.changeSession, code.now);
	const reset = useReaderAuthReset(auth, code.now, session.invalidateReader);

	return {
		reader: session.reader,
		busy: auth.busy,
		error: auth.error,
		initialized: session.initialized,
		loginSeconds: code.loginSeconds,
		registerSeconds: code.registerSeconds,
		tick: code.tick,
		initialize: session.initialize,
		login: session.login,
		register: registration.register,
		verifyRegistration: registration.verifyRegistration,
		registrationVerified: registration.registrationVerified,
		resetRegistration: registration.resetRegistration,
		sendCode: code.sendCode,
		logout: session.logout,
		resetPassword: reset.resetPassword,
		verifyResetEmail: reset.verifyResetEmail,
		resetVerified: reset.resetVerified,
		clearReset: reset.clearReset,
		resetSeconds: code.resetSeconds,
	};
}
