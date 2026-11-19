import { ref, watch, type Ref } from 'vue';
import type { ReaderSessionRes } from '~/shared/dto/session';
import type { ApiResponse } from '~/shared/types/api';

type Request = (url: string, options?: { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: object }) => Promise<ApiResponse<unknown>>;
export function useReaderWorkActions(reader: Ref<ReaderSessionRes | null>, workId: Ref<number | undefined>, request: Request = (url, options) => $fetch<ApiResponse<unknown>, string>(url, options)) {
  const favorited = ref(false);
  const loading = ref(false);
  const error = ref('');
  let generation = 0;
  async function call(url: string, options?: Parameters<Request>[1]) {
    const response = await request(url, options);
    if (response.code !== 0) throw new Error(response.message || '请求失败，请重试');
    return response.data;
  }
  async function load() {
    const token = ++generation;
    favorited.value = false;
    error.value = '';
    loading.value = false;
    const id = workId.value;
    if (!reader.value || !id) return;
    loading.value = true;
    // 只有详情成功交付公共作品 ID 后，才记录浏览；不影响已有章节进度。
    void call('/api/web/history/view', { method: 'POST', body: { workId: id } }).catch(() => {
      if (token === generation) error.value = '阅读记录保存失败，请重试';
    });
    try {
      const data = await call(`/api/web/favorites/${id}`);
      if (token === generation) favorited.value = Boolean(data && typeof data === 'object' && 'favorited' in data && data.favorited === true);
    } catch { if (token === generation) error.value = '收藏状态加载失败，请重试'; }
    finally { if (token === generation) loading.value = false; }
  }
  watch([() => reader.value?.id, workId], load, { immediate: true });
  async function toggle() {
    if (!reader.value || !workId.value || loading.value || error.value) return;
    const token = generation;
    loading.value = true;
    try {
      await call(`/api/web/favorites/${workId.value}`, { method: favorited.value ? 'DELETE' : 'PUT' });
      if (token === generation) favorited.value = !favorited.value;
    } catch { if (token === generation) error.value = '收藏操作失败，请重试'; }
    finally { if (token === generation) loading.value = false; }
  }
  return { favorited, loading, error, toggle, retry: load };
}
