import { afterEach, describe, expect, it, vi } from 'vitest';

import { BOOKMARK_ARTWORKS, getRandomArtwork } from '~/utils/artwork';

afterEach(() => vi.restoreAllMocks());

describe('随机手绘插图', () => {
  it('随机区间覆盖全部十三张素材', () => {
    expect(BOOKMARK_ARTWORKS).toHaveLength(13);
    const random = vi.spyOn(Math, 'random');
    for (let index = 0; index < 13; index++) {
      random.mockReturnValue((index + 0.5) / 13);
      expect(getRandomArtwork()).toBe(BOOKMARK_ARTWORKS[index]);
      expect(BOOKMARK_ARTWORKS[index]).toContain(`art-${String(index + 1).padStart(2, '0')}`);
    }
  });
});
