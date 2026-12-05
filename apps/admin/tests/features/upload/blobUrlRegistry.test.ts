import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlobUrlRegistry } from '@/features/upload/blob-url-registry';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('BlobUrlRegistry', () => {
  it('同任务同 Blob 幂等复用，并支持单 Blob 立即释放', () => {
    let seq = 0;
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      seq += 1;
      return `blob:mock-${seq}`;
    });
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    const registry = createBlobUrlRegistry();
    const blobA = new Blob(['a']);
    const blobB = new Blob(['b']);

    const url1 = registry.acquire('task-1', blobA);
    const url2 = registry.acquire('task-1', blobA);
    const url3 = registry.acquire('task-1', blobB);

    expect(url1).toBe('blob:mock-1');
    expect(url2).toBe(url1);
    expect(url3).toBe('blob:mock-2');
    expect(createSpy).toHaveBeenCalledTimes(2);
    expect(registry.count('task-1')).toBe(2);
    expect(registry.count()).toBe(2);

    registry.revokeBlob('task-1', blobA);
    expect(revokeSpy).toHaveBeenCalledWith('blob:mock-1');
    expect(registry.count('task-1')).toBe(1);

    registry.revokeBlobs('task-1', [null, undefined, blobB]);
    expect(revokeSpy).toHaveBeenCalledWith('blob:mock-2');
    expect(registry.count('task-1')).toBe(0);
    expect(registry.count()).toBe(0);
  });

  it('跨任务分桶隔离，revokeTask 与 revokeAll 彻底清零', () => {
    let seq = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      seq += 1;
      return `blob:bucket-${seq}`;
    });
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    const registry = createBlobUrlRegistry();
    const sharedBlob = new Blob(['same']);
    const otherBlob = new Blob(['other']);

    const urlA = registry.acquire('task-a', sharedBlob);
    const urlB = registry.acquire('task-b', sharedBlob);
    const urlC = registry.acquire('task-b', otherBlob);

    expect(urlA).not.toBe(urlB);
    expect(registry.count('task-a')).toBe(1);
    expect(registry.count('task-b')).toBe(2);
    expect(registry.count()).toBe(3);

    registry.revokeTask('task-a');
    expect(revokeSpy).toHaveBeenCalledWith(urlA);
    expect(registry.count('task-a')).toBe(0);
    expect(registry.count('task-b')).toBe(2);

    registry.revokeAll();
    expect(revokeSpy).toHaveBeenCalledWith(urlB);
    expect(revokeSpy).toHaveBeenCalledWith(urlC);
    expect(registry.count()).toBe(0);
  });
});
