import { afterEach, expect, it, vi } from 'vitest';

import {
  deleteObjectByKey,
  listDirectoryObjects,
  promoteDirectoryObjects,
} from '~/server/service/cos';

const client = vi.hoisted(() => ({
  getBucket: vi.fn<(params: Record<string, unknown>) => Promise<unknown>>(),
  deleteMultipleObject: vi.fn<(params: Record<string, unknown>) => Promise<unknown>>(),
  deleteObject: vi.fn<(params: Record<string, unknown>) => Promise<unknown>>(),
  putObjectCopy: vi.fn<(params: Record<string, unknown>) => Promise<unknown>>(),
}));
vi.mock('~/server/lib/cos', () => ({ useCOS: () => client }));
vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => ({
    storage: { cos: { bucket: 'bucket', region: 'region' } },
  }),
}));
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
  expect(client.getBucket.mock.calls[1]?.[0]).toMatchObject({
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
  await expect(deleteObjectByKey('ExtractNovel/a/')).rejects.toThrow('COS 目录清理失败');
  expect(client.deleteObject).not.toHaveBeenCalled();
});
it('复制失败后其余并发任务不再领取新文件', async () => {
  vi.stubGlobal('useRuntimeConfig', () => ({
    storage: { cos: { bucket: 'bucket', region: 'region' } },
  }));
  client.putObjectCopy.mockRejectedValueOnce(new Error('copy failed')).mockResolvedValue({});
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
