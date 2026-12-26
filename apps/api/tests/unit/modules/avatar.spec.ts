import sharp from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';

import { renderAvatar } from '#modules/resources/avatar.helper.ts';
import { IMAGE_COMPRESSION_PROFILES } from '@moelian/contracts/common';

const createTexturedRgbBuffer = (side: number): Buffer => {
  const raw = Buffer.alloc(side * side * 3);
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      const idx = (y * side + x) * 3;
      raw[idx] = (x * 7 + y * 3 + ((x ^ y) & 0x3f)) & 0xff;
      raw[idx + 1] = (x * 5 + y * 11 + ((x + y) & 0x1f)) & 0xff;
      raw[idx + 2] = ((x * 13) ^ (y * 17)) & 0xff;
    }
  }
  return raw;
};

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

it('受理 512×512 无损 PNG 并按共享质量 86 输出体积严格小于 q=90 的 512×512 WebP', async () => {
  const rawRgb = createTexturedRgbBuffer(512);
  const pngBytes = await sharp(rawRgb, { raw: { width: 512, height: 512, channels: 3 } })
    .png()
    .toBuffer();
  const q90Ref = await sharp(pngBytes).resize(512, 512).webp({ quality: 90 }).toBuffer();

  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(new Uint8Array(pngBytes), {
      headers: { 'content-length': String(pngBytes.length) },
    }),
  );

  const output = await renderAvatar(
    'https://cos.example.com/avatar.png',
    pngBytes.length,
    'Avatar/avatar.png',
  );
  const meta = await sharp(output).metadata();
  expect(IMAGE_COMPRESSION_PROFILES.userAvatar.webpQuality).toBe(86);
  expect(meta).toMatchObject({ format: 'webp', width: 512, height: 512 });
  expect(output.length).toBeLessThan(q90Ref.length);
});

it('兼容灰度期旧版主站上传的 512×512 WebP 头像', async () => {
  const webpBytes = await sharp(createTexturedRgbBuffer(512), {
    raw: { width: 512, height: 512, channels: 3 },
  })
    .webp({ quality: 90 })
    .toBuffer();

  vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(new Uint8Array(webpBytes), {
      headers: { 'content-length': String(webpBytes.length) },
    }),
  );

  const output = await renderAvatar(
    'https://cos.example.com/avatar.webp',
    webpBytes.length,
    'Avatar/avatar.webp',
  );
  const meta = await sharp(output).metadata();
  expect(meta).toMatchObject({ format: 'webp', width: 512, height: 512 });
});
