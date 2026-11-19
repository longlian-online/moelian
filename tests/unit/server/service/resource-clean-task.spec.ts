import { afterEach, expect, it, vi } from 'vitest';
import { cleanExpiredUploads } from '~/server/service/upload';
import { deleteExpiredResource } from '~/server/service/resource';
import logger from '~/server/lib/winston';

const runtime = vi.hoisted(() => ({ storage: { cos: { readOnly: false } } }));
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => runtime }));
vi.mock('~/server/service/upload', () => ({ cleanExpiredUploads: vi.fn() }));
vi.mock('~/server/service/resource', () => ({ deleteExpiredResource: vi.fn() }));
vi.mock('~/server/lib/winston', () => ({ default: { info: vi.fn(), error: vi.fn() } }));

afterEach(() => {
	vi.resetAllMocks();
	vi.unstubAllGlobals();
});

const loadTask = async (readOnly: boolean) => {
	vi.resetModules();
	runtime.storage.cos.readOnly = readOnly;
	vi.stubGlobal('useRuntimeConfig', () => runtime);
	vi.stubGlobal('defineTask', (task: unknown) => task);
	return (await import('~/server/tasks/resource_clean')).default;
};

it('只读清理任务直接跳过两个服务，不抢占资源或更改批次', async () => {
	const task = await loadTask(true);
	expect(await task.run({ name: 'resource_clean', payload: {}, context: {} })).toEqual({ result: 'COS 只读，跳过清理' });
	expect(cleanExpiredUploads).not.toHaveBeenCalled();
	expect(deleteExpiredResource).not.toHaveBeenCalled();
	expect(logger.info).toHaveBeenCalledExactlyOnceWith('COS 只读保护已启用，跳过资源清理任务');
	expect(logger.error).not.toHaveBeenCalled();
});

it('非只读清理任务维持原有服务调用', async () => {
	const task = await loadTask(false);
	expect(await task.run({ name: 'resource_clean', payload: {}, context: {} })).toEqual({ result: '清理完成' });
	expect(cleanExpiredUploads).toHaveBeenCalledOnce();
	expect(deleteExpiredResource).toHaveBeenCalledOnce();
});
