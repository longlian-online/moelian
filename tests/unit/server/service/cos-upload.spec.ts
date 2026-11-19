import { afterEach, expect, it, vi } from 'vitest';
import {
	listDirectoryObjects,
	deleteObjectByKey,
	promoteDirectoryObjects,
	getPresignedUploadUrl,
	getPresignedReadUrl,
	readTextObject,
	getDirAllObjectURLs,
	getDirAllObjectURLMap,
} from '~/server/service/cos';

const config = vi.hoisted(() => ({
	storage: { cos: { bucket: 'bucket', region: 'region', url: 'https://cdn.example', readOnly: false } },
}));
vi.mock('~/server/lib/winston', () => ({ default: { error: vi.fn() } }));
const useCOS = vi.hoisted(() => vi.fn());
const client = vi.hoisted(() => ({
	getObject: vi.fn(),
	getObjectUrl: vi.fn(),
	getBucket: vi.fn(),
	deleteMultipleObject: vi.fn(),
	deleteObject: vi.fn(),
	putObjectCopy: vi.fn(),
}));
vi.mock('~/server/lib/cos', () => ({ useCOS: () => { useCOS(); return client; } }));
vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => config }));
afterEach(() => {
	config.storage.cos.readOnly = false;
	vi.resetAllMocks();
	vi.unstubAllGlobals();
});
it('只读时所有写入口在初始化COS、列目录及进度回调前抛出受控异常', async () => {
	config.storage.cos.readOnly = true;
	vi.stubGlobal('useRuntimeConfig', () => config);
	const { COS_READ_ONLY, BusinessException } = await import('~/server/types/business_exception');
	expect(() => getPresignedUploadUrl({ key: 'private-key' })).toThrow(COS_READ_ONLY);
	for (const key of ['Cover/private-key', 'ExtractManga/a/', 'ExtractNovel/a/', 'UploadStaging/a/']) {
		await expect(deleteObjectByKey(key)).rejects.toBeInstanceOf(BusinessException);
	}
	const progress = vi.fn();
	for (const files of [[], [{ name: 'a.webp', size: 1 }]]) {
		await expect(promoteDirectoryObjects('source/', 'destination/', files, progress))
			.rejects.toMatchObject({ code: 50005, message: 'COS 只读保护已启用，禁止上传、复制和删除' });
	}
	expect(progress).not.toHaveBeenCalled();
	expect(useCOS).not.toHaveBeenCalled();
	for (const method of Object.values(client)) expect(method).not.toHaveBeenCalled();
});
it('只读仍允许URL、文本及目录读取和底层getBucket', async () => {
	config.storage.cos.readOnly = true;
	vi.stubGlobal('useRuntimeConfig', () => config);
	client.getObject.mockResolvedValue({ Body: Buffer.from('text') });
	client.getBucket.mockResolvedValue({ Contents: [{ Key: 'dir/a.webp', Size: '42' }], IsTruncated: 'false' });
	client.getObjectUrl.mockReturnValue('https://cdn.example/dir/a.webp');
	expect(getPresignedReadUrl({ key: '/dir/a.webp' })).toBe('https://cdn.example/dir/a.webp');
	expect(await readTextObject('dir/text.txt')).toBe('text');
	expect(await listDirectoryObjects('dir')).toEqual([{ key: 'dir/a.webp', size: 42 }]);
	expect(await getDirAllObjectURLs('dir/')).toEqual(['https://cdn.example/dir/a.webp']);
	expect(await getDirAllObjectURLMap('dir/')).toEqual([{ key: 'a', url: 'https://cdn.example/dir/a.webp' }]);
	expect(client.getBucket).toHaveBeenCalledTimes(3);
});
it('非只读仍允许签发上传URL和删除单文件', async () => {
	vi.stubGlobal('useRuntimeConfig', () => config);
	client.getObjectUrl.mockReturnValue('upload-url');
	client.deleteObject.mockResolvedValue({ statusCode: 204 });
	expect(getPresignedUploadUrl({ key: 'Cover/a' })).toBe('upload-url');
	expect(client.getObjectUrl).toHaveBeenCalledWith(expect.objectContaining({ Method: 'PUT' }), expect.any(Function));
	await deleteObjectByKey('Cover/a');
	expect(client.deleteObject).toHaveBeenCalledWith(expect.objectContaining({ Key: 'Cover/a' }));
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
it('复制失败后其余并发任务不再领取新文件', async () => {
	vi.stubGlobal('useRuntimeConfig', () => ({
		storage: { cos: { bucket: 'bucket', region: 'region' } },
	}));
	client.putObjectCopy
		.mockRejectedValueOnce(new Error('copy failed'))
		.mockResolvedValue({});
	const files = Array.from({ length: 50 }, (_, i) => ({
		name: `${String(i + 1).padStart(6, '0')}.webp`,
		size: 1,
	}));
	await expect(
		promoteDirectoryObjects('UploadStaging/b/c/', 'ExtractManga/b/c-x/', files),
	).rejects.toThrow('复制失败');
	// 首次失败时另外两个 worker 各有一个在途复制，失败后不再继续领取。
	expect(client.putObjectCopy.mock.calls.length).toBeLessThanOrEqual(3);
	expect(client.getBucket).not.toHaveBeenCalled();
});
