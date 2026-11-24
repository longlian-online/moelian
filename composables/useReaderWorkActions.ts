import { onScopeDispose, watch, type Ref } from 'vue';
import type { ReaderSessionRes } from '~/shared/dto/session';
import type { ApiResponse } from '~/shared/types/api';
import { useReaderFavorites, useReaderHistory, type ReaderWorkCall } from './reader-work/useReaderWorkOperations';

type Request = (url: string, options?: { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: object }) => Promise<ApiResponse<unknown>>;
type WorkAction = (token: number, id: number) => Promise<void>;

function createWorkCall(request: Request): ReaderWorkCall {
	return async (url, options) => {
		const response = await request(url, options);
		if (response.code !== 0) throw new Error(response.message || '请求失败，请重试');
		return response.data;
	};
}

export function useReaderWorkActions(
	reader: Ref<ReaderSessionRes | null>, workId: Ref<number | undefined>,
	request: Request = (url, options) => $fetch<ApiResponse<unknown>, string>(url, options),
) {
	let generation = 0;
	const isCurrent = (token: number) => token === generation;
	const call = createWorkCall(request);
	const favorites = useReaderFavorites(call, isCurrent);
	const history = useReaderHistory(call, isCurrent);

	function load() {
		const token = ++generation;
		favorites.reset();
		history.reset();
		const id = workId.value;
		if (!reader.value || !id) return;
		void history.recordView(token, id);
		void favorites.load(token, id);
	}
	async function withCurrentWork(action: WorkAction) {
		if (reader.value && workId.value) await action(generation, workId.value);
	}
	watch([() => reader.value?.id, workId], load, { immediate: true });
	onScopeDispose(() => { generation++; });

	return {
		favorited: favorites.favorited,
		loading: favorites.loading,
		error: favorites.error,
		toggle: () => withCurrentWork(favorites.toggle),
		retry: () => withCurrentWork(favorites.load),
		historyError: history.error,
		historyLoading: history.loading,
		retryHistory: () => withCurrentWork(history.recordView),
	};
}
