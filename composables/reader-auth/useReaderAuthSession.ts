import { useState } from '#app';
import { ref, type Ref } from 'vue';
import { ReaderPasswordLoginReq, type ReaderSessionRes } from '~/shared/dto/session';
import { EmailLoginReq } from '~/shared/dto/web/email-login';
import type { ReaderAuthContext, ReaderAuthOptions } from './useReaderAuthRequest';

type SessionState = {
	reader: Ref<ReaderSessionRes | null>;
	revision: Ref<number>;
	initialized: Ref<boolean>;
};
export type ReaderSessionChange = (url: string, options?: ReaderAuthOptions) => Promise<void>;

function parseReader(data: unknown): ReaderSessionRes {
	if (!data || typeof data !== 'object' || !('accountType' in data) || data.accountType !== 'reader'
		|| !('id' in data) || typeof data.id !== 'number' || !('username' in data) || typeof data.username !== 'string') {
		throw new Error('读者会话无效，请重试');
	}
	return { id: data.id, username: data.username, accountType: 'reader' };
}

async function initializeSession(state: SessionState, auth: ReaderAuthContext) {
	if (auth.busy.value) return;
	auth.busy.value = true;
	const revision = state.revision.value;
	try {
		const data = await auth.call('/api/web/session');
		if (revision === state.revision.value) state.reader.value = parseReader(data);
	} catch {
		if (revision === state.revision.value) state.reader.value = null;
	} finally {
		state.initialized.value = true;
		auth.busy.value = false;
	}
}

async function changeReaderSession(
	state: SessionState, auth: ReaderAuthContext, url: string, options?: ReaderAuthOptions,
) {
	const revision = ++state.revision.value;
	try {
		const data = await auth.call(url, options);
		if (revision !== state.revision.value) return;
		state.reader.value = options?.method === 'DELETE' ? null : parseReader(data);
	} finally {
		// 开始和结束都推进版本，使变更前、变更期间发出的查询都无法覆盖新会话。
		if (revision === state.revision.value) state.revision.value++;
	}
}

export function useReaderAuthSession(auth: ReaderAuthContext, shared: boolean) {
	const state: SessionState = {
		reader: shared ? useState<ReaderSessionRes | null>('reader-account', () => null) : ref(null),
		revision: shared ? useState('reader-account-revision', () => 0) : ref(0),
		initialized: ref(false),
	};
	const changeSession: ReaderSessionChange = (url, options) => changeReaderSession(state, auth, url, options);
	function invalidateReader(id: number) {
		state.revision.value++;
		if (state.reader.value?.id === id) state.reader.value = null;
	}

	function login(mode: 'password' | 'email', input: object) {
		return auth.run(async () => {
			const body = mode === 'password' ? ReaderPasswordLoginReq.parse(input) : EmailLoginReq.parse(input);
			const url = mode === 'password' ? '/api/web/session/password' : '/api/web/session';
			await changeSession(url, { method: 'POST', body });
		});
	}

	return {
		reader: state.reader,
		initialized: state.initialized,
		initialize: () => initializeSession(state, auth),
		changeSession,
		invalidateReader,
		login,
		logout: () => auth.run(() => changeSession('/api/web/session', { method: 'DELETE' })),
	};
}
