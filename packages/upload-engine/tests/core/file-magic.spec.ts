import { describe, expect, it } from 'vitest';

import { detectBlobMagic, detectBufferMagic } from '../../src/core/file-magic.ts';
import type { BlobSliceLike } from '../../src/core/file-magic.ts';

const asciiBytes = (text: string): Uint8Array =>
  Uint8Array.from(text, (ch) => ch.charCodeAt(0) & 0xff);

const makeBlobLike = (bytes: Uint8Array): BlobSliceLike => ({
  slice: (start?: number, end?: number) => ({
    arrayBuffer: async () => Promise.resolve(bytes.slice(start, end).buffer),
  }),
});

describe('zero-dependency file magic detector', () => {
  it('identifies supported images and rejects plain text spoofing BMP/image headers', async () => {
    const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    expect(detectBufferMagic(pngHeader)).toEqual({ ext: 'png', mime: 'image/png' });

    const jpegHeader = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    expect(detectBufferMagic(jpegHeader)).toEqual({ ext: 'jpg', mime: 'image/jpeg' });

    const webpHeader = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38,
      0x58,
    ]);
    expect(detectBufferMagic(webpHeader)).toEqual({ ext: 'webp', mime: 'image/webp' });

    const gifHeader = asciiBytes('GIF89a\u0010\u0000\u0010\u0000');
    expect(detectBufferMagic(gifHeader)).toEqual({ ext: 'gif', mime: 'image/gif' });

    const bmp = new Uint8Array(58);
    bmp[0] = 0x42;
    bmp[1] = 0x4d;
    new DataView(bmp.buffer).setUint32(14, 40, true);
    expect(detectBufferMagic(bmp)).toEqual({ ext: 'bmp', mime: 'image/bmp' });

    const avif = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0x00, 0x00, 0x00,
      0x00, 0x61, 0x76, 0x69, 0x66, 0x6d, 0x69, 0x66, 0x31,
    ]);
    expect(detectBufferMagic(avif)).toEqual({ ext: 'avif', mime: 'image/avif' });

    // 以 "BM" 开头的纯文本绝不能被误判为 BMP
    expect(detectBufferMagic(asciiBytes('BM is not a bitmap file, just plain text!'))).toBeNull();
    expect(
      detectBufferMagic(new Uint8Array([0xe7, 0xac, 0xac, 0xe4, 0xb8, 0x80, 0xe7, 0xab, 0xa0])),
    ).toBeNull();

    const zipHeader = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
    expect(await detectBlobMagic(makeBlobLike(zipHeader))).toEqual({
      ext: 'zip',
      mime: 'application/zip',
    });
  });

  it('identifies unsupported archive formats and common binary containers', () => {
    expect(detectBufferMagic(new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01]))?.ext).toBe(
      'rar',
    );
    expect(detectBufferMagic(new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))?.ext).toBe('7z');
    expect(detectBufferMagic(new Uint8Array([0x1f, 0x8b, 0x08, 0x00]))?.ext).toBe('gz');
    expect(detectBufferMagic(new Uint8Array([0x42, 0x5a, 0x68, 0x39]))?.ext).toBe('bz2');
    expect(detectBufferMagic(new Uint8Array([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]))?.ext).toBe('xz');
    expect(detectBufferMagic(new Uint8Array([0x28, 0xb5, 0x2f, 0xfd]))?.ext).toBe('zst');
    expect(detectBufferMagic(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))?.ext).toBe('pdf');

    const tar = new Uint8Array(512);
    tar.set([0x75, 0x73, 0x74, 0x61, 0x72], 257);
    expect(detectBufferMagic(tar)?.ext).toBe('tar');
  });
});
