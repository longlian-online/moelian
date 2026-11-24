import { ref } from 'vue';
import type { ApiResponse } from '~/shared/types/api';

export type ReaderAuthOptions = { method?: 'GET' | 'POST' | 'DELETE'; body?: object };
export type ReaderAuthRequest = (url: string, options?: ReaderAuthOptions) => Promise<ApiResponse<unknown>>;
export type ReaderAuthContext = ReturnType<typeof useReaderAuthRequest>;

function errorMessage(cause: unknown): string {
	if (cause && typeof cause === 'object') {
		if ('issues' in cause && Array.isArray(cause.issues)) {
			const message = cause.issues[0]?.message;
			if (typeof message === 'string' && message) return message;
		}
		const response = 'data' in cause ? cause.data : null;
		if (response && typeof response === 'object' && 'message' in response && typeof response.message === 'string') {
			return response.message;
		}
	}
	return cause instanceof Error ? cause.message : '请求失败，请稍后重试';
}

export function useReaderAuthRequest(injectedRequest?: ReaderAuthRequest) {
	const request: ReaderAuthRequest = injectedRequest ?? ((url, options) => $fetch<ApiResponse<unknown>, string>(url, options));
	const busy = ref(false);
	const error = ref('');

	async function call(url: string, options?: ReaderAuthOptions) {
		const response = await request(url, options);
		if (!response || response.code !== 0) throw new Error(response?.message || '请求失败，请稍后重试');
		return response.data;
	}

	async function run(action: () => Promise<void>) {
		if (busy.value) return false;
		busy.value = true;
		error.value = '';
		try {
			await action();
			return true;
		} catch (cause) {
			error.value = errorMessage(cause);
			return false;
		} finally {
			busy.value = false;
		}
	}

	return { busy, error, call, run };
}
