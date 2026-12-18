import { describe, expect, it, vi } from 'vitest';

import { countNovelWords, NovelIndexSchema, UPLOAD_LIMITS } from '@moelian/contracts/common';

import { createWorkerPool } from '../../src/client/worker-pool.ts';
import type { ProcessImageRequest, ProcessorWorkerApi } from '../../src/client/worker-types.ts';
import { probeImageDimensions } from '../../src/core/image-dimensions.ts';
import {
  buildRawZip,
  createIllustratedDocxFixture,
  createIllustratedEpubFixture,
  createLongStripPngFixture,
  createSyntheticJpeg,
  createSyntheticPng,
  encodeUtf16LeWithBom,
} from '../fixtures/synthetic-builders.ts';
import { getNodeTestProcessor } from './setup-wasm.ts';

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
  it('encodes regular PNG to smaller WebP q=90 and falls back to original when WebP is larger', async () => {
    const processor = getNodeTestProcessor();
    const gradientPng = createSyntheticPng(160, 160, { pattern: 'gradient' });

    const encoded = await processor.processImage({
      bytes: gradientPng,
      fileName: '001.png',
      scope: 'manga',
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

    // 高频黑白棋盘格 PNG 经无损压缩极小，转有损 WebP q=90 体积反增时应自动回退原图
    const checkerboardPng = createSyntheticPng(128, 128, { pattern: 'checkerboard' });
    const fallback = await processor.processImage({
      bytes: checkerboardPng,
      fileName: 'checkerboard.png',
      scope: 'manga',
      encodeWebp: true,
      allowSlicing: true,
      maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
    });

    expect(fallback.slices).toHaveLength(1);
    expect(fallback.slices[0]?.usedOriginal).toBe(true);
    expect(fallback.slices[0]?.ext).toBe('png');
    expect(fallback.slices[0]?.bytes.byteLength).toBe(checkerboardPng.byteLength);
  });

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
      { storageName: 'placeholder_1.png', width: 16, height: 16 },
      { storageName: 'placeholder_2.png', width: 20, height: 12 },
    ]);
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
    expect(epubRes.images.map((img) => img.storageName)).toEqual(['placeholder_1.png']);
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
});
