import { describe, expect, it, vi } from 'vitest';

import { countNovelWords, NovelIndexSchema, UPLOAD_LIMITS } from '@moelian/contracts/common';

import { createWorkerPool } from '../../src/client/worker-pool.ts';
import type { ProcessImageRequest, ProcessorWorkerApi } from '../../src/client/worker-types.ts';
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

describe('WASM image processor, pixel-budget worker pool, and pure-Worker novel parser', () => {
  it('encodes regular PNG to smaller WebP q=85 (smaller than q=90) and falls back to original when non-resized WebP is larger', async () => {
    const processor = getNodeTestProcessor();
    const gradientPng = createSyntheticPng(160, 160, { pattern: 'gradient' });

    const encoded = await processor.processImage({
      bytes: gradientPng,
      fileName: '001.png',
      scope: 'manga',
      profile: 'mangaPage',
      encodeWebp: true,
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

    // 同一像素在 q=85 下产物体积应严格小于历史 q=90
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
      encodeWebp: true,
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });

    expect(fallback.slices).toHaveLength(1);
    expect(fallback.slices[0]?.usedOriginal).toBe(true);
    expect(fallback.slices[0]?.ext).toBe('png');
    expect(fallback.slices[0]?.bytes.byteLength).toBe(checkerboardPng.byteLength);
  });

  it('scales down manga portrait, landscape spread, ultra-wide, oversized WebP, and preserves compliant WebP & alpha', async () => {
    const processor = getNodeTestProcessor();

    // 1. 竖页 2400x3360 -> 1600x2240（即使棋盘格原 PNG 很小，已触发缩放也不得回退回超尺寸原图）
    const portraitPng = createSyntheticPng(2400, 3360, { pattern: 'bands', bandHeight: 800 });
    const portraitRes = await processor.processImage({
      bytes: portraitPng,
      fileName: 'portrait.png',
      scope: 'manga',
      profile: 'mangaPage',
      encodeWebp: true,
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
      width: 1600,
      height: 2240,
    });
    expect(portraitSlice ? probeImageDimensions(portraitSlice.bytes) : null).toEqual({
      width: 1600,
      height: 2240,
    });

    // 2. 跨页横图 3200x2200 -> 2327x1600
    const spreadPng = createSyntheticPng(3200, 2200, { pattern: 'bands', bandHeight: 550 });
    const spreadRes = await processor.processImage({
      bytes: spreadPng,
      fileName: 'spread.png',
      scope: 'manga',
      profile: 'mangaPage',
      encodeWebp: true,
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });
    expect(spreadRes.slices).toHaveLength(1);
    const spreadSlice = spreadRes.slices[0];
    expect(spreadSlice).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 2327,
      height: 1600,
    });
    expect(spreadSlice ? probeImageDimensions(spreadSlice.bytes) : null).toEqual({
      width: 2327,
      height: 1600,
    });

    // 3. 超宽横图 4800x1600 -> 2400x800
    const ultraWidePng = createSyntheticPng(4800, 1600, { pattern: 'solid' });
    const ultraWideRes = await processor.processImage({
      bytes: ultraWidePng,
      fileName: 'ultra-wide.png',
      scope: 'manga',
      profile: 'mangaPage',
      encodeWebp: true,
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });
    expect(ultraWideRes.slices).toHaveLength(1);
    expect(ultraWideRes.slices[0]).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 2400,
      height: 800,
    });

    // 4. 超大静态 WebP（2400x3000）必须强制解码缩放重编至 1600x2000，合规 WebP（1600x2000）零重编跳过
    const bigWebpRgba = new Uint8ClampedArray(2400 * 3000 * 4);
    bigWebpRgba.fill(200);
    const oversizedWebp = await encodeNodeTestWebp(new ImageData(bigWebpRgba, 2400, 3000), 90);
    const compressedWebpRes = await processor.processImage({
      bytes: oversizedWebp,
      fileName: 'oversized.webp',
      scope: 'manga',
      profile: 'mangaPage',
      encodeWebp: true,
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });
    expect(compressedWebpRes.slices).toHaveLength(1);
    const compressedWebpSlice = compressedWebpRes.slices[0];
    expect(compressedWebpSlice).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 1600,
      height: 2000,
    });
    expect(compressedWebpSlice ? probeImageDimensions(compressedWebpSlice.bytes) : null).toEqual({
      width: 1600,
      height: 2000,
    });

    const compliantWebp = compressedWebpSlice?.bytes ?? new Uint8Array();
    const passThroughRes = await processor.processImage({
      bytes: compliantWebp,
      fileName: 'compliant.webp',
      scope: 'manga',
      profile: 'mangaPage',
      encodeWebp: true,
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });
    expect(passThroughRes.slices).toHaveLength(1);
    expect(passThroughRes.slices[0]?.usedOriginal).toBe(true);
    expect(passThroughRes.slices[0]?.bytes).toBe(compliantWebp);

    // 5. 半透明 Alpha 保留且预乘降采样无黑边晕染
    const alphaWidth = 2000;
    const alphaHeight = 2000;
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
      encodeWebp: true,
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });
    const alphaSlice = alphaRes.slices[0];
    expect(alphaSlice).toMatchObject({ width: 1600, height: 1600, usedOriginal: false });
    const decodedAlpha = await decodeNodeTestWebp(alphaSlice?.bytes ?? new Uint8Array());
    const leftPx = (800 * 1600 + 200) * 4;
    const rightPx = (800 * 1600 + 1400) * 4;
    expect(decodedAlpha.data[leftPx] ?? 0).toBeGreaterThan(200);
    expect(decodedAlpha.data[leftPx + 3] ?? 0).toBeGreaterThan(90);
    expect(decodedAlpha.data[leftPx + 3] ?? 255).toBeLessThan(170);
    expect(decodedAlpha.data[rightPx + 3] ?? 255).toBeLessThan(10);
  });

  it('scales wide long-strip 2000x25000 to width 1600 before 4000px slicing (5x 1600x4000) and avoids slicing when resized height <= 16383', async () => {
    const processor = getNodeTestProcessor();

    // 2000x25000 -> 缩宽后 1600x20000 仍超 16383 -> 分段直切 5 张 1600x4000
    const wideStrip = createSyntheticPng(2000, 25_000, { pattern: 'bands', bandHeight: 5000 });
    const wideRes = await processor.processImage({
      bytes: wideStrip,
      fileName: 'wide-strip.png',
      scope: 'manga',
      profile: 'mangaPage',
      encodeWebp: true,
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });
    expect(wideRes.originalWidth).toBe(2000);
    expect(wideRes.originalHeight).toBe(25_000);
    expect(wideRes.slices).toHaveLength(5);
    for (const slice of wideRes.slices) {
      expect(slice).toMatchObject({ ext: 'webp', usedOriginal: false, width: 1600, height: 4000 });
      expect(probeImageDimensions(slice.bytes)).toEqual({ width: 1600, height: 4000 });
    }

    // 2400x24000 -> 缩宽后 1600x16000 <= 16383 -> 输出单张无需切片
    const borderlineStrip = createSyntheticPng(2400, 24_000, {
      pattern: 'bands',
      bandHeight: 6000,
    });
    const singleRes = await processor.processImage({
      bytes: borderlineStrip,
      fileName: 'borderline-strip.png',
      scope: 'manga',
      profile: 'mangaPage',
      encodeWebp: true,
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });
    expect(singleRes.slices).toHaveLength(1);
    expect(singleRes.slices[0]).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 1600,
      height: 16_000,
    });
  }, 30_000);

  it('decodes 1000x20000 long-strip PNG via wasm-bindgen @jsquash/png and slices into 5x 1000x4000 WebP', async () => {
    const processor = getNodeTestProcessor();
    const longFile = createLongStripPngFixture();
    const longBytes = new Uint8Array(await longFile.arrayBuffer());

    expect(probeImageDimensions(longBytes)).toEqual({ width: 1000, height: 20_000 });

    const result = await processor.processImage({
      bytes: longBytes,
      fileName: longFile.name,
      scope: 'manga',
      encodeWebp: true,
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
        encodeWebp: true,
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
      encodeWebp: true,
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
          encodeWebp: true,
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
      const res = await processor.processNovelDocument({
        format: 'docx',
        bytes: docxBytes,
        fileName: 'repeated.docx',
      });

      expect(closeSpy).toHaveBeenCalledTimes(1);
      expect(NovelIndexSchema.parse(res.blocks)).toEqual([
        { type: 'img', url: 'placeholder_1', width: 30, height: 45 },
        { type: 'text', content: '中间段' },
        { type: 'img', url: 'placeholder_1', width: 30, height: 45 },
        { type: 'img', url: 'placeholder_2' },
        { type: 'img', url: 'placeholder_3', width: 640, height: 960 },
      ]);
      expect(res.images).toHaveLength(3);
      expect(res.images[1]?.width).toBeUndefined();
      expect(res.images[1]?.height).toBeUndefined();
      expect(res.images[2]?.width).toBe(640);
      expect(res.images[2]?.height).toBe(960);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('compresses large DOCX/EPUB illustrations to <=2048px WebP, syncs index.json dimensions, deduplicates references, and preserves GIF & animated WebP bytes', async () => {
    const processor = getNodeTestProcessor();
    const largePng = createSyntheticPng(3000, 2000, { pattern: 'bands', bandHeight: 500 });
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
      '  </w:body>',
      '</w:document>',
    ].join('\n');
    const relsXml = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
      '  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/large.png"/>',
      '  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/anim.gif"/>',
      '  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/anim.webp"/>',
      '</Relationships>',
    ].join('\n');
    const docxBytes = buildRawZip([
      { name: 'word/document.xml', data: new TextEncoder().encode(docxXml) },
      { name: 'word/_rels/document.xml.rels', data: new TextEncoder().encode(relsXml) },
      { name: 'word/media/large.png', data: largePng },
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
      { type: 'img', url: 'placeholder_1', width: 2048, height: 1365 },
      { type: 'img', url: 'placeholder_1', width: 2048, height: 1365 },
      { type: 'img', url: 'placeholder_2', width: 120, height: 90 },
      { type: 'img', url: 'placeholder_3', width: 3200, height: 1800 },
    ]);
    expect(docxRes.images).toHaveLength(3);
    expect(docxRes.images[0]).toMatchObject({
      storageName: 'placeholder_1.webp',
      ext: 'webp',
      mimeType: 'image/webp',
      width: 2048,
      height: 1365,
    });
    expect(probeImageDimensions(docxRes.images[0]?.bytes ?? new Uint8Array())).toEqual({
      width: 2048,
      height: 1365,
    });
    expect(docxRes.images[1]).toMatchObject({
      storageName: 'placeholder_2.gif',
      ext: 'gif',
      mimeType: 'image/gif',
      width: 120,
      height: 90,
    });
    expect(docxRes.images[1]?.bytes).toEqual(gifBytes);
    expect(docxRes.images[2]).toMatchObject({
      storageName: 'placeholder_3.webp',
      ext: 'webp',
      mimeType: 'image/webp',
      width: 3200,
      height: 1800,
    });
    expect(docxRes.images[2]?.bytes).toEqual(animWebpBytes);
    expect(isAnimatedWebp(docxRes.images[2]?.bytes ?? new Uint8Array())).toBe(true);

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
        data: createSyntheticPng(1500, 3000, { pattern: 'solid' }),
      },
    ]);
    const epubRes = await processor.processNovelDocument({
      format: 'epub',
      bytes: epubBytes,
      fileName: 'novel-compress.epub',
    });
    expect(NovelIndexSchema.parse(epubRes.blocks)).toEqual([
      { type: 'text', content: '插图页' },
      { type: 'img', url: 'placeholder_1', width: 1024, height: 2048 },
    ]);
    expect(epubRes.images[0]).toMatchObject({
      storageName: 'placeholder_1.webp',
      ext: 'webp',
      width: 1024,
      height: 2048,
    });
  });

  it('crops, rotates, and compresses single-asset profiles (workCover, workDefaultCover, tagCover, adminAvatar) accurately', async () => {
    const processor = getNodeTestProcessor();

    // 1. workCover: 2780x4000 -> 556x800, 小裁剪区 200x288 只缩不放
    const bigCoverPng = createSyntheticPng(2780, 4000, { pattern: 'bands', bandHeight: 1000 });
    const workCoverRes = await processor.processImage({
      bytes: bigCoverPng,
      fileName: 'cover.png',
      scope: 'single-asset',
      profile: 'workCover',
      encodeWebp: true,
      allowSlicing: false,
      maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
    });
    expect(workCoverRes.slices[0]).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 556,
      height: 800,
    });

    const smallCropRes = await processor.processImage({
      bytes: createSyntheticPng(400, 400, { pattern: 'gradient' }),
      fileName: 'small-cover.png',
      scope: 'single-asset',
      profile: 'workCover',
      transform: { crop: { x: 10, y: 20, width: 200, height: 288 }, rotation: 0 },
      encodeWebp: true,
      allowSlicing: false,
      maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
    });
    expect(smallCropRes.slices[0]).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 200,
      height: 288,
    });

    // 2. 顺时针旋转 90° 后裁剪左上象限：原图左下纯蓝应旋转至左上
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
    // 200x100 顺时针转 90° 为 100x200，原左下（宽 100 高 50）落入旋转后左上 [0..50, 0..100]
    const rotatedCropRes = await processor.processImage({
      bytes: quadPng,
      fileName: 'rotated.png',
      scope: 'single-asset',
      profile: 'workCover',
      transform: { crop: { x: 0, y: 0, width: 50, height: 100 }, rotation: 90 },
      encodeWebp: true,
      allowSlicing: false,
      maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
    });
    const rotatedSlice = rotatedCropRes.slices[0];
    expect(rotatedSlice).toMatchObject({
      ext: 'webp',
      width: 50,
      height: 100,
      usedOriginal: false,
    });
    const decodedRotated = await decodeNodeTestWebp(rotatedSlice?.bytes ?? new Uint8Array());
    const centerPx = (50 * 50 + 25) * 4;
    expect(decodedRotated.data[centerPx + 2] ?? 0).toBeGreaterThan(200);
    expect(decodedRotated.data[centerPx] ?? 255).toBeLessThan(60);

    // 3. tagCover 2400x1800 -> 800x600
    const tagRes = await processor.processImage({
      bytes: createSyntheticPng(2400, 1800, { pattern: 'bands', bandHeight: 450 }),
      fileName: 'tag.png',
      scope: 'single-asset',
      profile: 'tagCover',
      encodeWebp: true,
      allowSlicing: false,
      maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
    });
    expect(tagRes.slices[0]).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 800,
      height: 600,
    });

    // 4. adminAvatar 1024x1024 -> 512x512
    const avatarRes = await processor.processImage({
      bytes: createSyntheticPng(1024, 1024, { pattern: 'gradient' }),
      fileName: 'avatar.png',
      scope: 'single-asset',
      profile: 'adminAvatar',
      encodeWebp: true,
      allowSlicing: false,
      maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
    });
    expect(avatarRes.slices[0]).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 512,
      height: 512,
    });

    // 5. workDefaultCover 278x400 保持原尺寸并按 q=82 编码（体积严格小于 q=90）
    const defaultCoverRgba = new Uint8ClampedArray(278 * 400 * 4);
    for (let y = 0; y < 400; y += 1) {
      for (let x = 0; x < 278; x += 1) {
        const px = (y * 278 + x) * 4;
        defaultCoverRgba[px] = (x * 7 + y * 3) & 0xff;
        defaultCoverRgba[px + 1] = (x * 5 + y * 11) & 0xff;
        defaultCoverRgba[px + 2] = ((x ^ y) * 13) & 0xff;
        defaultCoverRgba[px + 3] = 255;
      }
    }
    const defaultCoverPng = createPngFromRgba(278, 400, defaultCoverRgba);
    const defaultCoverRes = await processor.processImage({
      bytes: defaultCoverPng,
      fileName: 'default-cover.png',
      scope: 'single-asset',
      profile: 'workDefaultCover',
      encodeWebp: true,
      allowSlicing: false,
      maxOutputBytes: UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES,
    });
    const defaultSlice = defaultCoverRes.slices[0];
    expect(defaultSlice).toMatchObject({
      ext: 'webp',
      usedOriginal: false,
      width: 278,
      height: 400,
    });
    const q90Default = await encodeNodeTestWebp(new ImageData(defaultCoverRgba, 278, 400), 90);
    expect(defaultSlice?.bytes.byteLength ?? Infinity).toBeLessThan(q90Default.byteLength);
  });
});
