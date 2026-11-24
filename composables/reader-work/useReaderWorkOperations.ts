import { ref } from 'vue';

export type ReaderWorkCall = (url: string, options?: { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: object }) => Promise<unknown>;
type IsCurrent = (token: number) => boolean;

function useReaderWorkOperation(isCurrent: IsCurrent) {
	const loading = ref(false);
	const error = ref('');
	function reset() {
		loading.value = false;
		error.value = '';
	}
	async function run(token: number, message: string, action: () => Promise<void>) {
		if (loading.value) return;
		error.value = '';
		loading.value = true;
		try {
			await action();
		} catch {
			if (isCurrent(token)) error.value = message;
		} finally {
			if (isCurrent(token)) loading.value = false;
		}
	}
	return { loading, error, reset, run };
}

export function useReaderFavorites(call: ReaderWorkCall, isCurrent: IsCurrent) {
	const favorited = ref(false);
	const operation = useReaderWorkOperation(isCurrent);

	async function load(token: number, id: number) {
		await operation.run(token, '收藏状态加载失败，请重试', async () => {
			const data = await call(`/api/web/favorites/${id}`);
			if (isCurrent(token)) favorited.value = Boolean(data && typeof data === 'object' && 'favorited' in data && data.favorited === true);
		});
	}
	async function toggle(token: number, id: number) {
		if (operation.error.value) return;
		await operation.run(token, '收藏操作失败，请重试', async () => {
			await call(`/api/web/favorites/${id}`, { method: favorited.value ? 'DELETE' : 'PUT' });
			if (isCurrent(token)) favorited.value = !favorited.value;
		});
	}
	function reset() {
		operation.reset();
		favorited.value = false;
	}

	return { favorited, loading: operation.loading, error: operation.error, reset, load, toggle };
}

export function useReaderHistory(call: ReaderWorkCall, isCurrent: IsCurrent) {
	const operation = useReaderWorkOperation(isCurrent);
	async function recordView(token: number, id: number) {
		await operation.run(token, '阅读记录保存失败，请重试', async () => {
			await call('/api/web/history/view', { method: 'POST', body: { workId: id } });
		});
	}
	return { loading: operation.loading, error: operation.error, reset: operation.reset, recordView };
}
