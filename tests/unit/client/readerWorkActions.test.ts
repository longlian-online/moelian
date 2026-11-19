import { afterEach, expect, test, vi } from 'vitest';
import { effectScope, nextTick, ref } from 'vue';
import { useReaderWorkActions } from '~/composables/useReaderWorkActions';
import type { ReaderSessionRes } from '~/shared/dto/session';
const scopes: ReturnType<typeof effectScope>[] = [];
afterEach(() => scopes.splice(0).forEach(scope => scope.stop()));
const ok = (data: unknown = null) => ({ code: 0, message: 'ok', data });
function setup() {
  const reader = ref<ReaderSessionRes | null>(null);
  const workId = ref<number | undefined>(undefined);
  const request = vi.fn().mockResolvedValue(ok({ favorited: false }));
  const scope = effectScope(); scopes.push(scope);
  const state = scope.run(() => useReaderWorkActions(reader, workId, request))!;
  return { reader, workId, request, state };
}
async function settle() { await nextTick(); await Promise.resolve(); await Promise.resolve(); }
test('游客及详情尚未成功不发浏览写请求；登录后详情记录一次', async () => {
  const { reader, workId, request } = setup();
  workId.value = 3; await settle(); expect(request).not.toHaveBeenCalled();
  reader.value = { id: 7, username: 'A', accountType: 'reader' }; await settle();
  expect(request).toHaveBeenCalledWith('/api/web/history/view', { method: 'POST', body: { workId: 3 } });
  expect(request).toHaveBeenCalledWith('/api/web/favorites/3', undefined);
});
test('业务code失败不误标收藏，重试成功后PUT/DELETE切换', async () => {
  const { reader, workId, request, state } = setup();
  reader.value = { id: 7, username: 'A', accountType: 'reader' }; workId.value = 3;
  request.mockResolvedValue({ code: 123, message: '失败', data: null }); await settle();
  expect(state.error.value).toBeTruthy(); expect(state.favorited.value).toBe(false);
  request.mockResolvedValue(ok({ favorited: false })); await state.retry();
  await state.toggle(); expect(state.favorited.value).toBe(true);
  expect(request).toHaveBeenCalledWith('/api/web/favorites/3', { method: 'PUT' });
  await state.toggle(); expect(state.favorited.value).toBe(false);
  expect(request).toHaveBeenCalledWith('/api/web/favorites/3', { method: 'DELETE' });
});
test('退出后丢弃旧账号未完成响应和收藏缓存', async () => {
  const { reader, workId, request, state } = setup();
  let resolve!: (value: ReturnType<typeof ok>) => void;
  request.mockImplementation((url: string) => url.endsWith('/view') ? Promise.resolve(ok()) : new Promise(r => { resolve = r; }));
  reader.value = { id: 7, username: 'A', accountType: 'reader' }; workId.value = 3; await settle();
  reader.value = null; await settle(); resolve(ok({ favorited: true })); await settle();
  expect(state.favorited.value).toBe(false); expect(state.loading.value).toBe(false);
});
