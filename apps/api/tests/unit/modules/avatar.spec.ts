import sharp from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';

import { renderAvatar } from '#modules/resources/avatar.helper.ts';

afterEach(() => {
  vi.restoreAllMocks();
});

it.each([
  [127, 127],
  [128, 200],
  [513, 513],
])('拒绝尺寸不合规的头像 %i × %i', async (width, height) => {
  const bytes = await sharp({ create: { width, height, channels: 3, background: 'red' } })
    .webp()
    .toBuffer();
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(new Uint8Array(bytes), { headers: { 'content-length': String(bytes.length) } }),
  );
  await expect(
    renderAvatar('https://cos.example.com/avatar.webp', bytes.length, 'Avatar/avatar.webp'),
  ).rejects.toMatchObject({ code: 'RESOURCE_INVALID' });
});
