import { describe, expect, it, vi } from 'vitest';

import { orpc } from '@/lib/orpc/client';
import { createAppQueryClient } from '@/lib/query-client';
import { invalidateWorkChapterCaches } from '@/lib/query-keys';

describe('lib/query-keys', () => {
  it('invalidateWorkChapterCaches 使用传入的隔离 QueryClient 精准失效 4 组跨域缓存', () => {
    const client = createAppQueryClient();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries').mockResolvedValue();

    invalidateWorkChapterCaches(client, 42);

    expect(invalidateSpy).toHaveBeenCalledTimes(4);
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: orpc.admin.chapters.list.key({ input: { params: { workId: 42 } } }),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: orpc.admin.works.get.key({ input: { params: { id: 42 } } }),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: orpc.admin.works.list.key(),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: orpc.admin.analytics.pulse.key(),
    });
  });

  it('传入 chapterId 时同步失效 chapters.preview 缓存', () => {
    const client = createAppQueryClient();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries').mockResolvedValue();

    invalidateWorkChapterCaches(client, 42, 88);

    expect(invalidateSpy).toHaveBeenCalledTimes(5);
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: orpc.admin.chapters.preview.key({ input: { params: { id: 88 } } }),
    });
  });
});
