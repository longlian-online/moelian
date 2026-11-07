import { afterEach, expect, it, vi } from 'vitest';
const client = vi.hoisted(() => ({
	getBucket: vi.fn(),
	deleteMultipleObject: vi.fn(),
	deleteObject: vi.fn(),
}));
vi.mock('~/server/lib/cos', () => ({ useCOS: () => client }));
vi.mock('#app/nuxt', () => ({
	useRuntimeConfig: () => ({
		storage: { cos: { bucket: 'bucket', region: 'region' } },
	}),
}));
import { listDirectoryObjects, deleteObjectByKey } from '~/server/service/cos';
afterEach(() => {
	vi.resetAllMocks();
	vi.unstubAllGlobals();
});
it('上传校验遍历超过1000个对象的目录且不匹配相邻前缀', async () => {
	vi.stubGlobal('useRuntimeConfig', () => ({
		storage: { cos: { bucket: 'bucket', region: 'region' } },
	}));
	client.getBucket
		.mockResolvedValueOnce({
			Contents: [{ Key: 'ExtractManga/a/000001.webp', Size: '42' }],
			IsTruncated: 'true',
			NextMarker: 'page2',
		})
		.mockResolvedValueOnce({
			Contents: [{ Key: 'ExtractManga/a/000002.webp', Size: '51' }],
			IsTruncated: 'false',
		});
	expect(await listDirectoryObjects('ExtractManga/a')).toEqual([
		{ key: 'ExtractManga/a/000001.webp', size: 42 },
		{ key: 'ExtractManga/a/000002.webp', size: 51 },
	]);
	expect(client.getBucket.mock.calls[1][0]).toMatchObject({
		Prefix: 'ExtractManga/a/',
		Marker: 'page2',
	});
});
it('小说目录清理包括所有文件并报告部分删除失败', async () => {
	vi.stubGlobal('useRuntimeConfig', () => ({
		storage: { cos: { bucket: 'bucket', region: 'region' } },
	}));
	client.getBucket.mockResolvedValue({
		Contents: [{ Key: 'ExtractNovel/a/index.json', Size: '23' }],
		IsTruncated: 'false',
	});
	client.deleteMultipleObject.mockResolvedValue({
		Error: [{ Key: 'ExtractNovel/a/index.json' }],
	});
	await expect(deleteObjectByKey('ExtractNovel/a/')).rejects.toThrow();
	expect(client.deleteObject).not.toHaveBeenCalled();
});
