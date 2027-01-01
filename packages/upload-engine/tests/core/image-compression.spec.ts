import { describe, expect, it } from 'vitest';

import {
  inspectWebpPassThrough,
  normalizePixelCropArea,
  normalizeRightAngleRotation,
  resolveImageResizeTarget,
} from '../../src/core/image-compression.ts';
import { isAnimatedWebp, probeImageDimensions } from '../../src/core/image-dimensions.ts';

const writeFourCc = (target: Uint8Array, offset: number, fourCc: string): void => {
  for (let index = 0; index < 4; index += 1) {
    target[offset + index] = fourCc.charCodeAt(index);
  }
};

const makeVp8xWebp = (width: number, height: number, flags: number): Uint8Array => {
  const bytes = new Uint8Array(30);
  writeFourCc(bytes, 0, 'RIFF');
  new DataView(bytes.buffer).setUint32(4, 22, true);
  writeFourCc(bytes, 8, 'WEBP');
  writeFourCc(bytes, 12, 'VP8X');
  new DataView(bytes.buffer).setUint32(16, 10, true);
  bytes[20] = flags;
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  bytes[24] = wMinus1 & 0xff;
  bytes[25] = (wMinus1 >> 8) & 0xff;
  bytes[26] = (wMinus1 >> 16) & 0xff;
  bytes[27] = hMinus1 & 0xff;
  bytes[28] = (hMinus1 >> 8) & 0xff;
  bytes[29] = (hMinus1 >> 16) & 0xff;
  return bytes;
};

const makeVp8LossyWebp = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(30);
  writeFourCc(bytes, 0, 'RIFF');
  new DataView(bytes.buffer).setUint32(4, 22, true);
  writeFourCc(bytes, 8, 'WEBP');
  writeFourCc(bytes, 12, 'VP8 ');
  new DataView(bytes.buffer).setUint32(16, 10, true);
  bytes[23] = 0x9d;
  bytes[24] = 0x01;
  bytes[25] = 0x2a;
  new DataView(bytes.buffer).setUint16(26, width, true);
  new DataView(bytes.buffer).setUint16(28, height, true);
  return bytes;
};

const makeVp8lLosslessWebp = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(30);
  writeFourCc(bytes, 0, 'RIFF');
  new DataView(bytes.buffer).setUint32(4, 22, true);
  writeFourCc(bytes, 8, 'WEBP');
  writeFourCc(bytes, 12, 'VP8L');
  new DataView(bytes.buffer).setUint32(16, 10, true);
  bytes[20] = 0x2f;
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  new DataView(bytes.buffer).setUint32(21, bits, true);
  return bytes;
};

describe('image-compression core', () => {
  it('母版 long-edge 模式保留 4096px 内原分辨率，仅超 4096px 时等比兜底缩入', () => {
    for (const profile of ['workCover', 'tagCover', 'adminAvatar', 'novelImage'] as const) {
      expect(resolveImageResizeTarget(2780, 4000, profile)).toEqual({
        width: 2780,
        height: 4000,
        resized: false,
      });
      expect(resolveImageResizeTarget(4096, 4096, profile)).toEqual({
        width: 4096,
        height: 4096,
        resized: false,
      });
      expect(resolveImageResizeTarget(6000, 4000, profile)).toEqual({
        width: 4096,
        height: 2731,
        resized: true,
      });
      expect(resolveImageResizeTarget(2048, 8192, profile)).toEqual({
        width: 1024,
        height: 4096,
        resized: true,
      });
    }
  });

  it('workDefaultCover 的 contain 模式严格对齐 1112x1600 且只缩不放', () => {
    expect(resolveImageResizeTarget(1112, 1600, 'workDefaultCover')).toEqual({
      width: 1112,
      height: 1600,
      resized: false,
    });
    expect(resolveImageResizeTarget(556, 800, 'workDefaultCover')).toEqual({
      width: 556,
      height: 800,
      resized: false,
    });
    expect(resolveImageResizeTarget(2224, 3200, 'workDefaultCover')).toEqual({
      width: 1112,
      height: 1600,
      resized: true,
    });
  });

  it('manga 模式区分竖页/方图/长条漫（仅限宽 2000）与跨页横图（限框 3000x2000）', () => {
    expect(resolveImageResizeTarget(2400, 3360, 'mangaPage')).toEqual({
      width: 2000,
      height: 2800,
      resized: true,
    });
    expect(resolveImageResizeTarget(2500, 25_000, 'mangaPage')).toEqual({
      width: 2000,
      height: 20_000,
      resized: true,
    });
    expect(resolveImageResizeTarget(1600, 20_000, 'mangaPage')).toEqual({
      width: 1600,
      height: 20_000,
      resized: false,
    });
    expect(resolveImageResizeTarget(2000, 2000, 'mangaPage')).toEqual({
      width: 2000,
      height: 2000,
      resized: false,
    });
    expect(resolveImageResizeTarget(2400, 2400, 'mangaPage')).toEqual({
      width: 2000,
      height: 2000,
      resized: true,
    });

    expect(resolveImageResizeTarget(4000, 2500, 'mangaPage')).toEqual({
      width: 3000,
      height: 1875,
      resized: true,
    });
    expect(resolveImageResizeTarget(3200, 2400, 'mangaPage')).toEqual({
      width: 2667,
      height: 2000,
      resized: true,
    });
    expect(resolveImageResizeTarget(3000, 2000, 'mangaPage')).toEqual({
      width: 3000,
      height: 2000,
      resized: false,
    });
    expect(resolveImageResizeTarget(2400, 1600, 'mangaPage')).toEqual({
      width: 2400,
      height: 1600,
      resized: false,
    });
  });

  it('极端长宽比缩入时防舍入下溢为 0 或超过上限', () => {
    const ultraWide = resolveImageResizeTarget(10_000, 1, 'novelImage');
    expect(ultraWide).toEqual({ width: 4096, height: 1, resized: true });

    const ultraTall = resolveImageResizeTarget(1, 10_000, 'workDefaultCover');
    expect(ultraTall).toEqual({ width: 1, height: 1600, resized: true });

    const narrowWideCover = resolveImageResizeTarget(10_000, 2, 'tagCover');
    expect(narrowWideCover.width).toBeLessThanOrEqual(4096);
    expect(narrowWideCover.height).toBeGreaterThanOrEqual(1);
    expect(narrowWideCover.resized).toBe(true);
  });

  it('对非正或非有限宽高安全返回原值且 resized=false', () => {
    expect(resolveImageResizeTarget(0, 800, 'workCover')).toEqual({
      width: 0,
      height: 800,
      resized: false,
    });
    expect(resolveImageResizeTarget(-100, 200, 'mangaPage')).toEqual({
      width: -100,
      height: 200,
      resized: false,
    });
    expect(resolveImageResizeTarget(Number.NaN, 500, 'novelImage')).toEqual({
      width: Number.NaN,
      height: 500,
      resized: false,
    });
    expect(resolveImageResizeTarget(Number.POSITIVE_INFINITY, 500, 'novelImage')).toEqual({
      width: Number.POSITIVE_INFINITY,
      height: 500,
      resized: false,
    });
  });

  it('normalizePixelCropArea 安全归一化浮点与越界裁剪框', () => {
    expect(
      normalizePixelCropArea({ x: 10.4, y: 20.6, width: 100.2, height: 199.8 }, 500, 500),
    ).toEqual({ x: 10, y: 21, width: 101, height: 199 });

    expect(normalizePixelCropArea({ x: -10, y: -5, width: 50, height: 40 }, 100, 100)).toEqual({
      x: 0,
      y: 0,
      width: 40,
      height: 35,
    });

    expect(normalizePixelCropArea({ x: 80, y: 90, width: 50, height: 50 }, 100, 100)).toEqual({
      x: 80,
      y: 90,
      width: 20,
      height: 10,
    });

    expect(normalizePixelCropArea({ x: 120, y: 120, width: 0, height: -5 }, 100, 100)).toEqual({
      x: 99,
      y: 99,
      width: 1,
      height: 1,
    });

    expect(() => normalizePixelCropArea({ x: 0, y: 0, width: 10, height: 10 }, 0, 100)).toThrow(
      RangeError,
    );
  });

  it('isAnimatedWebp 与 probeImageDimensions 准确区分静态与动图 WebP', () => {
    const animatedVp8x = makeVp8xWebp(640, 480, 0x02 | 0x10);
    const staticVp8xAlpha = makeVp8xWebp(640, 480, 0x10);
    const staticVp8 = makeVp8LossyWebp(800, 600);
    const staticVp8l = makeVp8lLosslessWebp(512, 512);

    expect(isAnimatedWebp(animatedVp8x)).toBe(true);
    expect(probeImageDimensions(animatedVp8x)).toEqual({ width: 640, height: 480 });

    expect(isAnimatedWebp(staticVp8xAlpha)).toBe(false);
    expect(probeImageDimensions(staticVp8xAlpha)).toEqual({ width: 640, height: 480 });

    expect(isAnimatedWebp(staticVp8)).toBe(false);
    expect(probeImageDimensions(staticVp8)).toEqual({ width: 800, height: 600 });

    expect(isAnimatedWebp(staticVp8l)).toBe(false);
    expect(probeImageDimensions(staticVp8l)).toEqual({ width: 512, height: 512 });

    expect(isAnimatedWebp(new Uint8Array(10))).toBe(false);
    expect(isAnimatedWebp(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
  });

  it('inspectWebpPassThrough 统一判定静态合规放行、超尺寸重编、切片触发与动图场景边界', () => {
    const compliantCover = makeVp8LossyWebp(2400, 3456);
    const oversizedCover = makeVp8LossyWebp(5000, 3000);
    const tallStripWebp = makeVp8lLosslessWebp(2000, 16_383);
    const longStripNeedsSlice = makeVp8xWebp(2000, 18_000, 0x00);
    const oversizedManga = makeVp8LossyWebp(2400, 3400);
    const animatedWebp = makeVp8xWebp(1200, 1200, 0x02);

    expect(
      inspectWebpPassThrough(compliantCover, {
        profile: 'workCover',
        allowAnimatedPassThrough: false,
        allowSlicing: false,
      }),
    ).toEqual({
      passThrough: true,
      animated: false,
      probed: { width: 2400, height: 3456 },
    });

    expect(
      inspectWebpPassThrough(oversizedCover, {
        profile: 'workCover',
        allowAnimatedPassThrough: false,
        allowSlicing: false,
      }),
    ).toEqual({
      passThrough: false,
      animated: false,
      probed: { width: 5000, height: 3000 },
    });

    expect(
      inspectWebpPassThrough(tallStripWebp, {
        profile: 'mangaPage',
        allowAnimatedPassThrough: false,
        allowSlicing: true,
      }).passThrough,
    ).toBe(true);

    expect(
      inspectWebpPassThrough(longStripNeedsSlice, {
        profile: 'mangaPage',
        allowAnimatedPassThrough: false,
        allowSlicing: true,
      }).passThrough,
    ).toBe(false);

    expect(
      inspectWebpPassThrough(oversizedManga, {
        profile: 'mangaPage',
        allowAnimatedPassThrough: false,
        allowSlicing: true,
      }).passThrough,
    ).toBe(false);

    expect(
      inspectWebpPassThrough(animatedWebp, {
        profile: 'novelImage',
        allowAnimatedPassThrough: true,
        allowSlicing: false,
      }),
    ).toEqual({
      passThrough: true,
      animated: true,
      probed: { width: 1200, height: 1200 },
    });

    expect(
      inspectWebpPassThrough(animatedWebp, {
        profile: 'workCover',
        allowAnimatedPassThrough: false,
        allowSlicing: false,
      }),
    ).toEqual({
      passThrough: false,
      animated: true,
      probed: { width: 1200, height: 1200 },
    });
  });

  it('normalizeRightAngleRotation 仅接受 90° 整数倍并对非法角度显式抛错', () => {
    expect(normalizeRightAngleRotation()).toBe(0);
    expect(normalizeRightAngleRotation(0)).toBe(0);
    expect(normalizeRightAngleRotation(90)).toBe(90);
    expect(normalizeRightAngleRotation(180)).toBe(180);
    expect(normalizeRightAngleRotation(270)).toBe(270);
    expect(normalizeRightAngleRotation(360)).toBe(0);
    expect(normalizeRightAngleRotation(-90)).toBe(270);
    expect(normalizeRightAngleRotation(-180)).toBe(180);
    expect(() => normalizeRightAngleRotation(45)).toThrow(RangeError);
    expect(() => normalizeRightAngleRotation(Number.NaN)).toThrow(RangeError);
  });
});
