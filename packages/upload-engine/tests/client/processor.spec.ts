import { describe, expect, it, vi } from 'vitest';

import { countNovelWords, NovelIndexSchema, UPLOAD_LIMITS } from '@moelian/contracts/common';

import { createWorkerPool } from '../../src/client/worker-pool.ts';
import type { ProcessImageRequest, ProcessorWorkerApi } from '../../src/client/worker-types.ts';
import { processNovelDocument } from '../../src/client/workers/novel-processor.ts';
import { isAnimatedWebp, probeImageDimensions } from '../../src/core/image-dimensions.ts';
import {
  buildRawZip,
  createAnimatedWebpFixture,
  createIllustratedDocxFixture,
  createIllustratedEpubFixture,
  createLongStripPngFixture,
  createPngFromRgba,
  createSyntheticGif,
  createSyntheticJpeg,
  createSyntheticPng,
  encodeUtf16LeWithBom,
} from '../fixtures/synthetic-builders.ts';
import { decodeNodeTestWebp, encodeNodeTestWebp, getNodeTestProcessor } from './setup-wasm.ts';

const isWebpHeader = (bytes: Uint8Array): boolean =>
  bytes.byteLength >= 12 &&
  bytes[0] === 0x52 &&
  bytes[1] === 0x49 &&
  bytes[2] === 0x46 &&
  bytes[3] === 0x46 &&
  bytes[8] === 0x57 &&
  bytes[9] === 0x45 &&
  bytes[10] === 0x42 &&
  bytes[11] === 0x50;

const makeHeaderPng = (width: number, height: number): Uint8Array => {
  const header = new Uint8Array(24);
  header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  header.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
  const view = new DataView(header.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return header;
};

const makeHeaderBmp = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(58);
  bytes[0] = 0x42;
  bytes[1] = 0x4d;
  const view = new DataView(bytes.buffer);
  view.setUint32(2, bytes.byteLength, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  return bytes;
};

const makeHeaderAvif = (): Uint8Array =>
  new Uint8Array([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0x00, 0x00, 0x00, 0x00,
    0x61, 0x76, 0x69, 0x66, 0x6d, 0x69, 0x66, 0x31,
  ]);

describe('WASM image processor, pixel-budget worker pool, and pure-Worker novel parser', () => {
  it('encodes regular PNG to smaller WebP q=86 (smaller than q=90) and falls back to original when non-resized WebP is larger', async () => {
    const processor = getNodeTestProcessor();
    const gradientPng = createSyntheticPng(160, 160, { pattern: 'gradient' });

    const encoded = await processor.processImage({
      bytes: gradientPng,
      fileName: '001.png',
      scope: 'manga',
      profile: 'mangaPage',
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });

    expect(encoded.slices).toHaveLength(1);
    const first = encoded.slices[0];
    expect(first).toBeDefined();
    expect(first?.ext).toBe('webp');
    expect(first?.usedOriginal).toBe(false);
    expect(first?.width).toBe(160);
    expect(first?.height).toBe(160);
    expect(first ? isWebpHeader(first.bytes) : false).toBe(true);
    expect(first?.bytes.byteLength ?? Infinity).toBeLessThan(gradientPng.byteLength);

    // 同一像素在 q=86 下产物体积应严格小于历史 q=90
    const rgba160 = new Uint8ClampedArray(160 * 160 * 4);
    for (let y = 0; y < 160; y += 1) {
      for (let x = 0; x < 160; x += 1) {
        const px = (y * 160 + x) * 4;
        rgba160[px] = (x * 7 + y * 3) & 0xff;
        rgba160[px + 1] = (x * 5 + y * 11) & 0xff;
        rgba160[px + 2] = ((x ^ y) * 13) & 0xff;
        rgba160[px + 3] = 255;
      }
    }
    const q90Ref = await encodeNodeTestWebp(new ImageData(rgba160, 160, 160), 90);
    expect(first?.bytes.byteLength ?? Infinity).toBeLessThan(q90Ref.byteLength);

    // 高频黑白棋盘格 PNG 经无损压缩极小，未触发缩放时转有损 WebP 体积反增应自动回退原图
    const checkerboardPng = createSyntheticPng(128, 128, { pattern: 'checkerboard' });
    const fallback = await processor.processImage({
      bytes: checkerboardPng,
      fileName: 'checkerboard.png',
      scope: 'manga',
      profile: 'mangaPage',
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });

    expect(fallback.slices).toHaveLength(1);
    expect(fallback.slices[0]?.usedOriginal).toBe(true);
    expect(fallback.slices[0]?.ext).toBe('png');
    expect(fallback.slices[0]?.bytes.byteLength).toBe(checkerboardPng.byteLength);
  });

  it('scales down manga portrait (2000w), landscape spread (3000x2000), ultra-wide, oversized WebP, and preserves compliant WebP & alpha', async () => {
    const processor = getNodeTestProcessor();

    // 1. 竖页 2400x3360 -> 2000x2800（已触发缩放不得回退回超尺寸原图）
    const portraitPng = createSyntheticPng(2400, 3360, { pattern: 'bands', bandHeight: 800 });
    const portraitRes = await processor.processImage({
      bytes: portraitPng,
      fileName: 'portrait.png',
      scope: 'manga',
      profile: 'mangaPage',
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });
    expect(portraitRes.originalWidth).toBe(2400);
    expect(portraitRes.originalHeight).toBe(3360);
    expect(portraitRes.slices).toHaveLength(1);
    const portraitSlice = portraitRes.slices[0];
    expect(portraitSlice).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 2000,
      height: 2800,
    });
    expect(portraitSlice ? probeImageDimensions(portraitSlice.bytes) : null).toEqual({
      width: 2000,
      height: 2800,
    });

    // 2. 跨页横图 3200x2400 -> 2667x2000
    const spreadPng = createSyntheticPng(3200, 2400, { pattern: 'bands', bandHeight: 600 });
    const spreadRes = await processor.processImage({
      bytes: spreadPng,
      fileName: 'spread.png',
      scope: 'manga',
      profile: 'mangaPage',
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });
    expect(spreadRes.slices).toHaveLength(1);
    const spreadSlice = spreadRes.slices[0];
    expect(spreadSlice).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 2667,
      height: 2000,
    });
    expect(spreadSlice ? probeImageDimensions(spreadSlice.bytes) : null).toEqual({
      width: 2667,
      height: 2000,
    });

    // 3. 超宽横图 4800x1600 -> 3000x1000
    const ultraWidePng = createSyntheticPng(4800, 1600, { pattern: 'solid' });
    const ultraWideRes = await processor.processImage({
      bytes: ultraWidePng,
      fileName: 'ultra-wide.png',
      scope: 'manga',
      profile: 'mangaPage',
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });
    expect(ultraWideRes.slices).toHaveLength(1);
    expect(ultraWideRes.slices[0]).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 3000,
      height: 1000,
    });

    // 4. 超大静态 WebP（2400x3000）必须强制解码缩放重编至 2000x2500，合规 WebP（2000x2500）零重编跳过
    const bigWebpRgba = new Uint8ClampedArray(2400 * 3000 * 4);
    bigWebpRgba.fill(200);
    const oversizedWebp = await encodeNodeTestWebp(new ImageData(bigWebpRgba, 2400, 3000), 90);
    const compressedWebpRes = await processor.processImage({
      bytes: oversizedWebp,
      fileName: 'oversized.webp',
      scope: 'manga',
      profile: 'mangaPage',
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });
    expect(compressedWebpRes.slices).toHaveLength(1);
    const compressedWebpSlice = compressedWebpRes.slices[0];
    expect(compressedWebpSlice).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 2000,
      height: 2500,
    });
    expect(compressedWebpSlice ? probeImageDimensions(compressedWebpSlice.bytes) : null).toEqual({
      width: 2000,
      height: 2500,
    });

    const compliantWebp = compressedWebpSlice?.bytes ?? new Uint8Array();
    const passThroughRes = await processor.processImage({
      bytes: compliantWebp,
      fileName: 'compliant.webp',
      scope: 'manga',
      profile: 'mangaPage',
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });
    expect(passThroughRes.slices).toHaveLength(1);
    expect(passThroughRes.slices[0]?.usedOriginal).toBe(true);
    expect(passThroughRes.slices[0]?.bytes).toBe(compliantWebp);

    // 5. 半透明 Alpha 保留且预乘降采样无黑边晕染（2400x2400 -> 2000x2000）
    const alphaWidth = 2400;
    const alphaHeight = 2400;
    const alphaRgba = new Uint8ClampedArray(alphaWidth * alphaHeight * 4);
    for (let y = 0; y < alphaHeight; y += 1) {
      for (let x = 0; x < alphaWidth; x += 1) {
        const px = (y * alphaWidth + x) * 4;
        if (x < alphaWidth / 2) {
          alphaRgba[px] = 240;
          alphaRgba[px + 1] = 40;
          alphaRgba[px + 2] = 40;
          alphaRgba[px + 3] = 128;
        }
      }
    }
    const alphaPng = createPngFromRgba(alphaWidth, alphaHeight, alphaRgba);
    const alphaRes = await processor.processImage({
      bytes: alphaPng,
      fileName: 'alpha.png',
      scope: 'manga',
      profile: 'mangaPage',
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });
    const alphaSlice = alphaRes.slices[0];
    expect(alphaSlice).toMatchObject({ width: 2000, height: 2000, usedOriginal: false });
    const decodedAlpha = await decodeNodeTestWebp(alphaSlice?.bytes ?? new Uint8Array());
    const leftPx = (1000 * 2000 + 250) * 4;
    const rightPx = (1000 * 2000 + 1750) * 4;
    expect(decodedAlpha.data[leftPx] ?? 0).toBeGreaterThan(200);
    expect(decodedAlpha.data[leftPx + 3] ?? 0).toBeGreaterThan(90);
    expect(decodedAlpha.data[leftPx + 3] ?? 255).toBeLessThan(170);
    expect(decodedAlpha.data[rightPx + 3] ?? 255).toBeLessThan(10);
  });

  it('scales wide long-strip 2500x25000 to width 2000 before 4000px slicing (5x 2000x4000) and avoids slicing when resized height <= 16383', async () => {
    const processor = getNodeTestProcessor();

    // 2500x25000 -> 缩宽后 2000x20000 仍超 16383 -> 分段直切 5 张 2000x4000
    const wideStrip = createSyntheticPng(2500, 25_000, { pattern: 'bands', bandHeight: 5000 });
    const wideRes = await processor.processImage({
      bytes: wideStrip,
      fileName: 'wide-strip.png',
      scope: 'manga',
      profile: 'mangaPage',
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });
    expect(wideRes.originalWidth).toBe(2500);
    expect(wideRes.originalHeight).toBe(25_000);
    expect(wideRes.slices).toHaveLength(5);
    for (const slice of wideRes.slices) {
      expect(slice).toMatchObject({ ext: 'webp', usedOriginal: false, width: 2000, height: 4000 });
      expect(probeImageDimensions(slice.bytes)).toEqual({ width: 2000, height: 4000 });
    }

    // 2500x20000 -> 缩宽后 2000x16000 <= 16383 -> 输出单张无需切片
    const borderlineStrip = createSyntheticPng(2500, 20_000, {
      pattern: 'bands',
      bandHeight: 5000,
    });
    const singleRes = await processor.processImage({
      bytes: borderlineStrip,
      fileName: 'borderline-strip.png',
      scope: 'manga',
      profile: 'mangaPage',
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });
    expect(singleRes.slices).toHaveLength(1);
    expect(singleRes.slices[0]).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 2000,
      height: 16_000,
    });
  }, 40_000);

  it('decodes 1000x20000 long-strip PNG via wasm-bindgen @jsquash/png and slices into 5x 1000x4000 WebP', async () => {
    const processor = getNodeTestProcessor();
    const longFile = createLongStripPngFixture();
    const longBytes = new Uint8Array(await longFile.arrayBuffer());

    expect(probeImageDimensions(longBytes)).toEqual({ width: 1000, height: 20_000 });

    const result = await processor.processImage({
      bytes: longBytes,
      fileName: longFile.name,
      scope: 'manga',
      profile: 'mangaPage',
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });

    expect(result.originalWidth).toBe(1000);
    expect(result.originalHeight).toBe(20_000);
    expect(result.slices).toHaveLength(5);

    for (const slice of result.slices) {
      expect(slice.ext).toBe('webp');
      expect(slice.usedOriginal).toBe(false);
      expect(slice.width).toBe(1000);
      expect(slice.height).toBe(4000);
      expect(isWebpHeader(slice.bytes)).toBe(true);
      expect(probeImageDimensions(slice.bytes)).toEqual({ width: 1000, height: 4000 });
    }
  });

  it('rejects >16383px image whose format lacks CPU WASM decoder instead of returning unsliced original', async () => {
    const processor = getNodeTestProcessor();
    const tallBmp = makeHeaderBmp(800, 20_000);
    expect(probeImageDimensions(tallBmp)).toEqual({ width: 800, height: 20_000 });

    await expect(
      processor.processImage({
        bytes: tallBmp,
        fileName: 'tall.bmp',
        scope: 'manga',
        profile: 'mangaPage',
        allowSlicing: true,
        maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
      }),
    ).rejects.toThrow('不支持切片转码');
  });

  it('decodes JPEG via Emscripten @jsquash/jpeg lazy codec path', async () => {
    const processor = getNodeTestProcessor();
    const jpegBytes = createSyntheticJpeg();
    expect(probeImageDimensions(jpegBytes)).toEqual({ width: 8, height: 8 });

    const result = await processor.processImage({
      bytes: jpegBytes,
      fileName: 'sample.jpg',
      scope: 'manga',
      profile: 'mangaPage',
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });

    expect(result.originalWidth).toBe(8);
    expect(result.originalHeight).toBe(8);
    expect(result.slices).toHaveLength(1);
    expect(result.slices[0]?.width).toBe(8);
    expect(result.slices[0]?.height).toBe(8);
  });

  it('enforces 80M pixel in-flight budget gate across 4 concurrent 6000x6000 (36M px) images', async () => {
    let activeCount = 0;
    let peakCount = 0;
    const mockProcessor: ProcessorWorkerApi = {
      processImage: async (request: ProcessImageRequest) => {
        activeCount += 1;
        peakCount = Math.max(peakCount, activeCount);
        await new Promise((resolve) => {
          setTimeout(resolve, 15);
        });
        activeCount -= 1;
        return {
          slices: [
            {
              bytes: request.bytes,
              ext: 'webp',
              mimeType: 'image/webp',
              width: 6000,
              height: 6000,
              usedOriginal: false,
            },
          ],
          originalWidth: 6000,
          originalHeight: 6000,
        };
      },
      processNovelDocument: async () => {
        throw new Error('not called');
      },
    };

    const pool = createWorkerPool({
      concurrency: 4,
      processorOverride: mockProcessor,
    });

    try {
      const header6k = makeHeaderPng(6000, 6000);
      expect(probeImageDimensions(header6k)).toEqual({ width: 6000, height: 6000 });

      const jobs = [1, 2, 3, 4].map((index) =>
        pool.processImage({
          bytes: header6k,
          fileName: `big-${index}.png`,
          scope: 'manga',
          profile: 'mangaPage',
          allowSlicing: true,
          maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
        }),
      );

      const results = await Promise.all(jobs);
      expect(results).toHaveLength(4);
      // 4 x 36M 像素在 80M 预算下并发峰值严格 <= 2（72M <= 80M）
      expect(peakCount).toBe(2);
      expect(pool.getInFlightPixels()).toBe(0);
    } finally {
      pool.dispose();
    }
  });

  it.each([
    ['BMP', makeHeaderBmp(1, 1), '格式'],
    ['大图', makeHeaderPng(6000, 5000), '像素'],
  ] as const)('投稿 DOCX 拦截%s，管理端沿用原有规则', async (_, image, reason) => {
    const processor = getNodeTestProcessor();
    const file = createIllustratedDocxFixture('测试.docx', image);
    const request = {
      format: 'docx' as const,
      fileName: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
    };
    await expect(processor.processNovelDocument({ ...request, submission: true })).rejects.toThrow(
      reason,
    );
    expect((await processor.processNovelDocument(request)).images).toHaveLength(2);
  });
  it('parses DOCX (skipping mc:Fallback), EPUB (preserving inline tags inside div), and UTF-16 TXT, and rejects DOCX/EPUB ZIP bombs & encryption', async () => {
    const processor = getNodeTestProcessor();

    const docxFile = createIllustratedDocxFixture();
    const docxRes = await processor.processNovelDocument({
      format: 'docx',
      bytes: new Uint8Array(await docxFile.arrayBuffer()),
      fileName: docxFile.name,
    });

    expect(NovelIndexSchema.parse(docxRes.blocks)).toEqual([
      { type: 'text', content: '001' },
      { type: 'text', content: 'Hello World' },
      { type: 'img', url: 'placeholder_1', width: 16, height: 16 },
      { type: 'text', content: '表格段落内容' },
      { type: 'img', url: 'placeholder_2', width: 20, height: 12 },
    ]);
    expect(
      docxRes.images.map((img) => ({
        storageName: img.storageName,
        width: img.width,
        height: img.height,
      })),
    ).toEqual([
      { storageName: 'placeholder_1.webp', width: 16, height: 16 },
      { storageName: 'placeholder_2.webp', width: 20, height: 12 },
    ]);
    expect(docxRes.images.every((img) => isWebpHeader(img.bytes))).toBe(true);
    expect(JSON.parse(new TextDecoder().decode(docxRes.indexJsonBytes))).toEqual(docxRes.blocks);
    expect(docxRes.wordCount).toBe(countNovelWords(docxRes.blocks));
    expect(new TextDecoder().decode(docxRes.indexJsonBytes)).not.toContain('base64');

    // Word mc:AlternateContent 跳过 Fallback 防止图文重复
    const altContentXml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">',
      '  <w:body>',
      '    <w:p>',
      '      <mc:AlternateContent>',
      '        <mc:Choice><w:r><w:t>唯一正文</w:t></w:r></mc:Choice>',
      '        <mc:Fallback><w:r><w:t>重复回退</w:t></w:r></mc:Fallback>',
      '      </mc:AlternateContent>',
      '    </w:p>',
      '  </w:body>',
      '</w:document>',
    ].join('\n');
    const altDocxBytes = buildRawZip([
      { name: 'word/document.xml', data: new TextEncoder().encode(altContentXml) },
    ]);
    const altDocxRes = await processor.processNovelDocument({
      format: 'docx',
      bytes: altDocxBytes,
      fileName: 'alt.docx',
    });
    expect(altDocxRes.blocks).toEqual([{ type: 'text', content: '唯一正文' }]);

    const epubFile = createIllustratedEpubFixture();
    const epubRes = await processor.processNovelDocument({
      format: 'epub',
      bytes: new Uint8Array(await epubFile.arrayBuffer()),
      fileName: epubFile.name,
    });

    expect(NovelIndexSchema.parse(epubRes.blocks)).toEqual([
      { type: 'text', content: '第一幕正文段落。' },
      { type: 'img', url: 'placeholder_1', width: 24, height: 24 },
      { type: 'text', content: '第二幕收束段落。' },
    ]);
    expect(epubRes.images.map((img) => img.storageName)).toEqual(['placeholder_1.webp']);
    expect(isWebpHeader(epubRes.images[0]?.bytes ?? new Uint8Array())).toBe(true);
    expect(epubRes.images[0]?.width).toBe(24);
    expect(epubRes.images[0]?.height).toBe(24);
    expect(JSON.parse(new TextDecoder().decode(epubRes.indexJsonBytes))).toEqual(epubRes.blocks);
    expect(new TextDecoder().decode(epubRes.indexJsonBytes)).not.toContain('不应该进入正文');
    expect(new TextDecoder().decode(epubRes.indexJsonBytes)).not.toContain('base64');

    // EPUB <div> 内混排行内标签 <em>/<span> 不应拆成 3 个独立段落
    const inlineEpubBytes = buildRawZip([
      {
        name: 'META-INF/container.xml',
        data: new TextEncoder().encode(
          '<?xml version="1.0"?><container version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>',
        ),
      },
      {
        name: 'OEBPS/content.opf',
        data: new TextEncoder().encode(
          '<?xml version="1.0"?><package><manifest><item id="c1" href="c1.xhtml"/></manifest><spine><itemref idref="c1"/></spine></package>',
        ),
      },
      {
        name: 'OEBPS/c1.xhtml',
        data: new TextEncoder().encode(
          '<?xml version="1.0"?><html><body><div>今天<em>天气</em><span>真好</span></div></body></html>',
        ),
      },
    ]);
    const inlineEpubRes = await processor.processNovelDocument({
      format: 'epub',
      bytes: inlineEpubBytes,
      fileName: 'inline.epub',
    });
    expect(inlineEpubRes.blocks).toEqual([{ type: 'text', content: '今天天气真好' }]);

    // DOCX / EPUB ZIP 容器加密与炸弹防线
    const encryptedDocx = buildRawZip([
      {
        name: 'word/document.xml',
        data: new TextEncoder().encode('<w:document/>'),
        encryptedFlag: true,
      },
    ]);
    await expect(
      processor.processNovelDocument({
        format: 'docx',
        bytes: encryptedDocx,
        fileName: 'encrypted.docx',
      }),
    ).rejects.toThrow('加密压缩包');

    const bombEpub = buildRawZip([
      {
        name: 'META-INF/container.xml',
        data: new TextEncoder().encode('<container/>'),
        declaredUncompressedSizeOverride: UPLOAD_LIMITS.MAX_ARCHIVE_UNCOMPRESSED_BYTES + 1024,
      },
    ]);
    await expect(
      processor.processNovelDocument({
        format: 'epub',
        bytes: bombEpub,
        fileName: 'bomb.epub',
      }),
    ).rejects.toThrow('安全上限');

    const txtBytes = encodeUtf16LeWithBom(
      '\u3000\u3000第一段正文。\r\n\r\n\u3000\u3000第二段正文。',
    );
    const txtRes = await processor.processNovelDocument({
      format: 'txt',
      bytes: txtBytes,
      fileName: '第一章.txt',
    });

    expect(txtRes.detectedEncoding).toBe('utf-16le');
    expect(NovelIndexSchema.parse(txtRes.blocks)).toEqual([
      { type: 'text', content: '第一段正文。' },
      { type: 'text', content: '第二段正文。' },
    ]);
    expect(txtRes.images).toEqual([]);
  });

  it('preserves dimensions for duplicate novel images, uses createImageBitmap for JPEG EXIF, and omits oversized dimensions', async () => {
    const processor = getNodeTestProcessor();
    const repeatedPng = createSyntheticPng(30, 45);
    const oversizedPng = makeHeaderPng(UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE + 1, 800);
    const jpegBytes = createSyntheticJpeg();

    const repeatedDocxXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">',
      '  <w:body>',
      '    <w:p><w:r><w:drawing><a:blip r:embed="rId1"/></w:drawing></w:r></w:p>',
      '    <w:p><w:r><w:t>中间段</w:t></w:r></w:p>',
      '    <w:p><w:r><w:drawing><a:blip r:embed="rId1"/></w:drawing></w:r></w:p>',
      '    <w:p><w:r><w:drawing><a:blip r:embed="rId2"/></w:drawing></w:r></w:p>',
      '    <w:p><w:r><w:drawing><a:blip r:embed="rId3"/></w:drawing></w:r></w:p>',
      '  </w:body>',
      '</w:document>',
    ].join('\n');
    const repeatedRelsXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      '  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/repeat.png"/>',
      '  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/huge.png"/>',
      '  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/rotated.jpg"/>',
      '</Relationships>',
    ].join('\n');
    const docxBytes = buildRawZip([
      { name: 'word/document.xml', data: new TextEncoder().encode(repeatedDocxXml) },
      { name: 'word/_rels/document.xml.rels', data: new TextEncoder().encode(repeatedRelsXml) },
      { name: 'word/media/repeat.png', data: repeatedPng },
      { name: 'word/media/huge.png', data: oversizedPng },
      { name: 'word/media/rotated.jpg', data: jpegBytes },
    ]);

    const closeSpy = vi.fn<() => void>();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn<() => Promise<{ width: number; height: number; close: () => void }>>(async () => ({
        width: 640,
        height: 960,
        close: closeSpy,
      })),
    );
    try {
      // 1. CPU 路径把 8x8 JPEG 重编为无 EXIF 的 8x8 WebP（usedOriginal=false），index.json 必须记录真实 WebP 尺寸而非旧 JPEG 的 EXIF 尺寸
      const transcodedRes = await processor.processNovelDocument({
        format: 'docx',
        bytes: docxBytes,
        fileName: 'repeated.docx',
      });

      expect(closeSpy).not.toHaveBeenCalled();
      expect(NovelIndexSchema.parse(transcodedRes.blocks)).toEqual([
        { type: 'img', url: 'placeholder_1', width: 30, height: 45 },
        { type: 'text', content: '中间段' },
        { type: 'img', url: 'placeholder_1', width: 30, height: 45 },
        { type: 'img', url: 'placeholder_2' },
        { type: 'img', url: 'placeholder_3', width: 8, height: 8 },
      ]);
      expect(transcodedRes.images).toHaveLength(3);
      expect(transcodedRes.images[1]?.width).toBeUndefined();
      expect(transcodedRes.images[1]?.height).toBeUndefined();
      expect(transcodedRes.images[2]).toMatchObject({
        ext: 'webp',
        width: 8,
        height: 8,
      });

      // 2. 当未重编（保留原 JPEG 字节）时，通过 createImageBitmap 探测 EXIF 旋转后的渲染宽高
      const rawRes = await processNovelDocument({
        format: 'docx',
        bytes: docxBytes,
        fileName: 'repeated-raw.docx',
      });
      expect(closeSpy).toHaveBeenCalledTimes(1);
      expect(rawRes.images[2]).toMatchObject({
        ext: 'jpg',
        width: 640,
        height: 960,
      });
      expect(NovelIndexSchema.parse(rawRes.blocks)[4]).toEqual({
        type: 'img',
        url: 'placeholder_3',
        width: 640,
        height: 960,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('preserves <=4096px DOCX/EPUB illustrations at master resolution, caps >4096px to 4096px WebP, syncs index.json, deduplicates references, and preserves GIF & animated WebP bytes', async () => {
    const processor = getNodeTestProcessor();
    const masterPng = createSyntheticPng(3000, 2000, { pattern: 'bands', bandHeight: 500 });
    const oversizedPng = createSyntheticPng(5000, 2500, { pattern: 'solid' });
    const gifBytes = createSyntheticGif(120, 90);
    const animWebpBytes = createAnimatedWebpFixture(3200, 1800);

    const docxXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">',
      '  <w:body>',
      '    <w:p><w:r><w:t>插画测试</w:t></w:r></w:p>',
      '    <w:p><w:r><w:drawing><a:blip r:embed="rId1"/></w:drawing></w:r></w:p>',
      '    <w:p><w:r><w:drawing><a:blip r:embed="rId1"/></w:drawing></w:r></w:p>',
      '    <w:p><w:r><w:drawing><a:blip r:embed="rId2"/></w:drawing></w:r></w:p>',
      '    <w:p><w:r><w:drawing><a:blip r:embed="rId3"/></w:drawing></w:r></w:p>',
      '    <w:p><w:r><w:drawing><a:blip r:embed="rId4"/></w:drawing></w:r></w:p>',
      '  </w:body>',
      '</w:document>',
    ].join('\n');
    const relsXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      '  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/master.png"/>',
      '  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/oversized.png"/>',
      '  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/anim.gif"/>',
      '  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/anim.webp"/>',
      '</Relationships>',
    ].join('\n');
    const docxBytes = buildRawZip([
      { name: 'word/document.xml', data: new TextEncoder().encode(docxXml) },
      { name: 'word/_rels/document.xml.rels', data: new TextEncoder().encode(relsXml) },
      { name: 'word/media/master.png', data: masterPng },
      { name: 'word/media/oversized.png', data: oversizedPng },
      { name: 'word/media/anim.gif', data: gifBytes },
      { name: 'word/media/anim.webp', data: animWebpBytes },
    ]);

    const docxRes = await processor.processNovelDocument({
      format: 'docx',
      bytes: docxBytes,
      fileName: 'novel-compress.docx',
    });

    expect(NovelIndexSchema.parse(docxRes.blocks)).toEqual([
      { type: 'text', content: '插画测试' },
      { type: 'img', url: 'placeholder_1', width: 3000, height: 2000 },
      { type: 'img', url: 'placeholder_1', width: 3000, height: 2000 },
      { type: 'img', url: 'placeholder_2', width: 4096, height: 2048 },
      { type: 'img', url: 'placeholder_3', width: 120, height: 90 },
      { type: 'img', url: 'placeholder_4', width: 3200, height: 1800 },
    ]);
    expect(docxRes.images).toHaveLength(4);
    expect(docxRes.images[0]).toMatchObject({
      storageName: 'placeholder_1.webp',
      ext: 'webp',
      mimeType: 'image/webp',
      width: 3000,
      height: 2000,
    });
    expect(docxRes.images[1]).toMatchObject({
      storageName: 'placeholder_2.webp',
      ext: 'webp',
      mimeType: 'image/webp',
      width: 4096,
      height: 2048,
    });
    expect(probeImageDimensions(docxRes.images[1]?.bytes ?? new Uint8Array())).toEqual({
      width: 4096,
      height: 2048,
    });
    expect(docxRes.images[2]).toMatchObject({
      storageName: 'placeholder_3.gif',
      ext: 'gif',
      mimeType: 'image/gif',
      width: 120,
      height: 90,
    });
    expect(docxRes.images[2]?.bytes).toEqual(gifBytes);
    expect(docxRes.images[3]).toMatchObject({
      storageName: 'placeholder_4.webp',
      ext: 'webp',
      mimeType: 'image/webp',
      width: 3200,
      height: 1800,
    });
    expect(docxRes.images[3]?.bytes).toEqual(animWebpBytes);
    expect(isAnimatedWebp(docxRes.images[3]?.bytes ?? new Uint8Array())).toBe(true);

    const epubBytes = buildRawZip([
      {
        name: 'META-INF/container.xml',
        data: new TextEncoder().encode(
          '<?xml version="1.0"?><container version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>',
        ),
      },
      {
        name: 'OEBPS/content.opf',
        data: new TextEncoder().encode(
          '<?xml version="1.0"?><package><manifest><item id="c1" href="c1.xhtml"/><item id="i1" href="img/tall.png"/></manifest><spine><itemref idref="c1"/></spine></package>',
        ),
      },
      {
        name: 'OEBPS/c1.xhtml',
        data: new TextEncoder().encode(
          '<?xml version="1.0"?><html><body><p>插图页</p><img src="img/tall.png"/></body></html>',
        ),
      },
      {
        name: 'OEBPS/img/tall.png',
        data: createSyntheticPng(2500, 5000, { pattern: 'solid' }),
      },
    ]);
    const epubRes = await processor.processNovelDocument({
      format: 'epub',
      bytes: epubBytes,
      fileName: 'novel-compress.epub',
    });
    expect(NovelIndexSchema.parse(epubRes.blocks)).toEqual([
      { type: 'text', content: '插图页' },
      { type: 'img', url: 'placeholder_1', width: 2048, height: 4096 },
    ]);
    expect(epubRes.images[0]).toMatchObject({
      storageName: 'placeholder_1.webp',
      ext: 'webp',
      width: 2048,
      height: 4096,
    });
  }, 30_000);

  it('crops, rotates, and preserves master resolution (4096px cap) for single-asset profiles and 1112x1600 for workDefaultCover', async () => {
    const processor = getNodeTestProcessor();

    // 1. workCover: 2780x4000 保留高质母版原分辨率，超 4096（5000x2500）兜底缩入 4096x2048
    const masterCoverPng = createSyntheticPng(2780, 4000, { pattern: 'bands', bandHeight: 1000 });
    const workCoverRes = await processor.processImage({
      bytes: masterCoverPng,
      fileName: 'cover.png',
      scope: 'single-asset',
      profile: 'workCover',
      allowSlicing: false,
      allowOriginalFallback: false,
      maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
    });
    expect(workCoverRes.slices[0]).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 2780,
      height: 4000,
    });

    const oversizedCoverRes = await processor.processImage({
      bytes: createSyntheticPng(5000, 2500, { pattern: 'solid' }),
      fileName: 'huge-cover.png',
      scope: 'single-asset',
      profile: 'workCover',
      allowSlicing: false,
      allowOriginalFallback: false,
      maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
    });
    expect(oversizedCoverRes.slices[0]).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 4096,
      height: 2048,
    });

    const smallCropRes = await processor.processImage({
      bytes: createSyntheticPng(400, 400, { pattern: 'gradient' }),
      fileName: 'small-cover.png',
      scope: 'single-asset',
      profile: 'workCover',
      transform: { crop: { x: 10, y: 20, width: 200, height: 288 }, rotation: 0 },
      allowSlicing: false,
      maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
    });
    expect(smallCropRes.slices[0]).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 200,
      height: 288,
    });

    // 2. 顺时针旋转 90° / 180° / 270° 后裁剪左上象限：红(TL) 绿(TR) 蓝(BL) 黄(BR)
    const quadW = 200;
    const quadH = 100;
    const quadRgba = new Uint8ClampedArray(quadW * quadH * 4);
    for (let y = 0; y < quadH; y += 1) {
      for (let x = 0; x < quadW; x += 1) {
        const px = (y * quadW + x) * 4;
        const isRight = x >= quadW / 2;
        const isBottom = y >= quadH / 2;
        if (!isRight && !isBottom) {
          quadRgba[px] = 240;
          quadRgba[px + 1] = 20;
          quadRgba[px + 2] = 20;
        } else if (isRight && !isBottom) {
          quadRgba[px] = 20;
          quadRgba[px + 1] = 220;
          quadRgba[px + 2] = 20;
        } else if (!isRight && isBottom) {
          quadRgba[px] = 20;
          quadRgba[px + 1] = 40;
          quadRgba[px + 2] = 240;
        } else {
          quadRgba[px] = 240;
          quadRgba[px + 1] = 220;
          quadRgba[px + 2] = 20;
        }
        quadRgba[px + 3] = 255;
      }
    }
    const quadPng = createPngFromRgba(quadW, quadH, quadRgba);
    // 200x100 顺时针转 90° 为 100x200，原左下纯蓝落入旋转后左上 [0..50, 0..100]
    const rotated90Res = await processor.processImage({
      bytes: quadPng,
      fileName: 'rotated-90.png',
      scope: 'single-asset',
      profile: 'workCover',
      transform: { crop: { x: 0, y: 0, width: 50, height: 100 }, rotation: 90 },
      allowSlicing: false,
      maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
    });
    const decoded90 = await decodeNodeTestWebp(rotated90Res.slices[0]?.bytes ?? new Uint8Array());
    const center90 = (50 * 50 + 25) * 4;
    expect(decoded90.data[center90 + 2] ?? 0).toBeGreaterThan(200);
    expect(decoded90.data[center90] ?? 255).toBeLessThan(60);

    // 顺时针转 180° 为 200x100，原右下纯黄落入旋转后左上 [0..100, 0..50]
    const rotated180Res = await processor.processImage({
      bytes: quadPng,
      fileName: 'rotated-180.png',
      scope: 'single-asset',
      profile: 'workCover',
      transform: { crop: { x: 0, y: 0, width: 100, height: 50 }, rotation: 180 },
      allowSlicing: false,
      maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
    });
    const decoded180 = await decodeNodeTestWebp(rotated180Res.slices[0]?.bytes ?? new Uint8Array());
    const center180 = (25 * 100 + 50) * 4;
    expect(decoded180.data[center180] ?? 0).toBeGreaterThan(200);
    expect(decoded180.data[center180 + 1] ?? 0).toBeGreaterThan(180);
    expect(decoded180.data[center180 + 2] ?? 255).toBeLessThan(60);

    // 顺时针转 270° 为 100x200，原右上纯绿落入旋转后左上 [0..50, 0..100]
    const rotated270Res = await processor.processImage({
      bytes: quadPng,
      fileName: 'rotated-270.png',
      scope: 'single-asset',
      profile: 'workCover',
      transform: { crop: { x: 0, y: 0, width: 50, height: 100 }, rotation: 270 },
      allowSlicing: false,
      maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
    });
    const decoded270 = await decodeNodeTestWebp(rotated270Res.slices[0]?.bytes ?? new Uint8Array());
    const center270 = (50 * 50 + 25) * 4;
    expect(decoded270.data[center270 + 1] ?? 0).toBeGreaterThan(180);
    expect(decoded270.data[center270] ?? 255).toBeLessThan(60);

    // 3. tagCover 保留 <=4096px 原分辨率（2400x1800），超 4096 缩入（4800x3600 -> 4096x3072）
    const tagRes = await processor.processImage({
      bytes: createSyntheticPng(2400, 1800, { pattern: 'bands', bandHeight: 450 }),
      fileName: 'tag.png',
      scope: 'single-asset',
      profile: 'tagCover',
      allowSlicing: false,
      allowOriginalFallback: false,
      maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
    });
    expect(tagRes.slices[0]).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 2400,
      height: 1800,
    });

    const oversizedTagRes = await processor.processImage({
      bytes: createSyntheticPng(4800, 3600, { pattern: 'solid' }),
      fileName: 'huge-tag.png',
      scope: 'single-asset',
      profile: 'tagCover',
      allowSlicing: false,
      allowOriginalFallback: false,
      maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
    });
    expect(oversizedTagRes.slices[0]).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 4096,
      height: 3072,
    });

    // 4. adminAvatar 保留 <=4096px 原分辨率（1024x1024）
    const avatarRes = await processor.processImage({
      bytes: createSyntheticPng(1024, 1024, { pattern: 'gradient' }),
      fileName: 'avatar.png',
      scope: 'single-asset',
      profile: 'adminAvatar',
      allowSlicing: false,
      allowOriginalFallback: false,
      maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
    });
    expect(avatarRes.slices[0]).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 1024,
      height: 1024,
    });

    // 5. workDefaultCover 1112x1600 保持原尺寸，关闭原图回退时纯色 PNG 也稳定产出 WebP，超限 2224x3200 缩入 1112x1600
    const solidDefaultRes = await processor.processImage({
      bytes: createSyntheticPng(1112, 1600, { pattern: 'solid' }),
      fileName: 'fallback-solid.png',
      scope: 'single-asset',
      profile: 'workDefaultCover',
      allowSlicing: false,
      allowOriginalFallback: false,
      maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
    });
    expect(solidDefaultRes.slices[0]).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 1112,
      height: 1600,
    });

    const oversizedDefaultRes = await processor.processImage({
      bytes: createSyntheticPng(2224, 3200, { pattern: 'solid' }),
      fileName: 'oversized-default.png',
      scope: 'single-asset',
      profile: 'workDefaultCover',
      allowSlicing: false,
      allowOriginalFallback: false,
      maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
    });
    expect(oversizedDefaultRes.slices[0]).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 1112,
      height: 1600,
    });

    // 6. 单图与漫画场景拒绝动图 WebP，避免静默突破像素上限
    const animWebp = createAnimatedWebpFixture(2400, 2400);
    await expect(
      processor.processImage({
        bytes: animWebp,
        fileName: 'anim-cover.webp',
        scope: 'single-asset',
        profile: 'workCover',
        allowSlicing: false,
        maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
      }),
    ).rejects.toThrow('动图 WebP');
    await expect(
      processor.processImage({
        bytes: animWebp,
        fileName: 'anim-manga.webp',
        scope: 'manga',
        profile: 'mangaPage',
        allowSlicing: true,
        maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
      }),
    ).rejects.toThrow('动图 WebP');
  }, 30_000);

  it('uses browser OffscreenCanvas fast path for AVIF crop/scale, EXIF orientation, single-pass rotation, and oversized AVIF rejection', async () => {
    const processor = getNodeTestProcessor();
    const avifBytes = makeHeaderAvif();
    const createdCanvases: Array<{
      width: number;
      height: number;
      ops: Array<string>;
      smoothingQuality: string;
    }> = [];

    class StubOffscreenCanvas {
      readonly width: number;
      readonly height: number;
      readonly ops: Array<string> = [];
      readonly contextState: {
        imageSmoothingEnabled: boolean;
        imageSmoothingQuality: string;
        scale: (x: number, y: number) => void;
        translate: (x: number, y: number) => void;
        rotate: (radians: number) => void;
        drawImage: (...args: ReadonlyArray<unknown>) => void;
        getImageData: (_x: number, _y: number, width: number, height: number) => ImageData;
      };

      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
        const ops = this.ops;
        const record = {
          width,
          height,
          ops,
          smoothingQuality: '',
        };
        createdCanvases.push(record);
        this.contextState = {
          imageSmoothingEnabled: false,
          get imageSmoothingQuality() {
            return record.smoothingQuality;
          },
          set imageSmoothingQuality(value: string) {
            record.smoothingQuality = value;
          },
          scale: (x, y) => {
            ops.push(`scale(${x.toFixed(4)},${y.toFixed(4)})`);
          },
          translate: (x, y) => {
            ops.push(`translate(${x},${y})`);
          },
          rotate: (radians) => {
            ops.push(`rotate(${radians.toFixed(4)})`);
          },
          drawImage: (...args) => {
            ops.push(`drawImage(${args.length})`);
          },
          getImageData: (_x, _y, imgWidth, imgHeight) => {
            const data = new Uint8ClampedArray(imgWidth * imgHeight * 4);
            data.fill(180);
            return new ImageData(data, imgWidth, imgHeight);
          },
        };
      }

      getContext(type: string) {
        return type === '2d' ? this.contextState : null;
      }
    }

    let nextBitmapDims = { width: 1200, height: 900 };
    const closeSpy = vi.fn<() => void>();
    vi.stubGlobal('OffscreenCanvas', StubOffscreenCanvas);
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn<() => Promise<{ width: number; height: number; close: () => void }>>(async () => ({
        width: nextBitmapDims.width,
        height: nextBitmapDims.height,
        close: closeSpy,
      })),
    );

    try {
      // 1. AVIF 旋转 90° 裁剪超 4096 兜底：允许 probed=null 进入快路径，且只分配一次目标尺寸 OffscreenCanvas（零全尺寸中间旋转画布）
      nextBitmapDims = { width: 5000, height: 2780 };
      const avifCropRes = await processor.processImage({
        bytes: avifBytes,
        fileName: 'cover.avif',
        scope: 'single-asset',
        profile: 'workCover',
        transform: { crop: { x: 0, y: 0, width: 2780, height: 5000 }, rotation: 90 },
        allowSlicing: false,
        allowOriginalFallback: false,
        maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
      });
      expect(avifCropRes.slices[0]).toMatchObject({
        ext: 'webp',
        usedOriginal: false,
        width: 2277,
        height: 4096,
      });
      expect(createdCanvases).toHaveLength(1);
      expect(createdCanvases[0]?.width).toBe(2277);
      expect(createdCanvases[0]?.height).toBe(4096);
      expect(createdCanvases[0]?.ops).toContain(`rotate(${(Math.PI / 2).toFixed(4)})`);

      // 2. EXIF 旋转 JPEG（头尺寸 8x8，浏览器按 EXIF 解出 2500x3500 竖页）按竖页缩入 2000x2800
      createdCanvases.length = 0;
      nextBitmapDims = { width: 2500, height: 3500 };
      const exifMangaRes = await processor.processImage({
        bytes: createSyntheticJpeg(),
        fileName: 'exif-portrait.jpg',
        scope: 'manga',
        profile: 'mangaPage',
        allowSlicing: true,
        maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
      });
      expect(exifMangaRes.originalWidth).toBe(2500);
      expect(exifMangaRes.originalHeight).toBe(3500);
      expect(exifMangaRes.slices[0]).toMatchObject({
        ext: 'webp',
        usedOriginal: false,
        width: 2000,
        height: 2800,
      });

      // 3. 小说内嵌超 4096 AVIF 插图经快路径缩入 4096x2048 并回写准确宽高至 index.json
      nextBitmapDims = { width: 5000, height: 2500 };
      const avifDocx = buildRawZip([
        {
          name: 'word/document.xml',
          data: new TextEncoder().encode(
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><w:body><w:p><w:r><w:drawing><a:blip r:embed="rId1"/></w:drawing></w:r></w:p></w:body></w:document>',
          ),
        },
        {
          name: 'word/_rels/document.xml.rels',
          data: new TextEncoder().encode(
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/scene.avif"/></Relationships>',
          ),
        },
        { name: 'word/media/scene.avif', data: avifBytes },
      ]);
      const novelAvifRes = await processor.processNovelDocument({
        format: 'docx',
        bytes: avifDocx,
        fileName: 'avif-novel.docx',
      });
      expect(novelAvifRes.images[0]).toMatchObject({
        storageName: 'placeholder_1.webp',
        ext: 'webp',
        width: 4096,
        height: 2048,
      });
      expect(NovelIndexSchema.parse(novelAvifRes.blocks)).toEqual([
        { type: 'img', url: 'placeholder_1', width: 4096, height: 2048 },
      ]);

      // 4. 超长 AVIF（高度 > 16383）经快路径实测尺寸后由 CPU 路径拒绝，不再静默返回 0x0 原图
      nextBitmapDims = { width: 1200, height: 20_000 };
      await expect(
        processor.processImage({
          bytes: avifBytes,
          fileName: 'long-strip.avif',
          scope: 'manga',
          profile: 'mangaPage',
          allowSlicing: true,
          maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
        }),
      ).rejects.toThrow('不支持切片转码');
      expect(closeSpy).toHaveBeenCalledTimes(4);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
