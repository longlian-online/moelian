import { afterEach, expect, it, vi } from 'vitest';

import { validateAvatar } from '~/utils/userAvatar';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('选择头像时拒绝非图片、恰好 2 MB 和过小的原图', async () => {
  expect(await validateAvatar(new File(['text'], 'x.txt', { type: 'text/plain' }))).toContain(
    'JPG',
  );
  expect(
    await validateAvatar(
      new File([new Uint8Array(2 * 1024 * 1024)], 'x.png', { type: 'image/png' }),
    ),
  ).toContain('2 MB');
  const close = vi.fn<() => void>();
  vi.stubGlobal(
    'createImageBitmap',
    vi
      .fn<() => Promise<{ width: number; height: number; close: () => void }>>()
      .mockResolvedValueOnce({ width: 127, height: 512, close })
      .mockResolvedValueOnce({ width: 128, height: 512, close }),
  );
  const file = new File(['fixture'], 'x.png', { type: 'image/png' });
  expect(await validateAvatar(file)).toContain('128');
  expect(await validateAvatar(file)).toBe('');
  expect(close).toHaveBeenCalledTimes(2);
});
