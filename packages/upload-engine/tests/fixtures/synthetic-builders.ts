import { deflateRawSync, deflateSync } from 'node:zlib';

import { UPLOAD_LIMITS } from '@moelian/contracts/common';

const TEXT_ENCODER = new TextEncoder();

const CRC32_TABLE: ReadonlyArray<number> = (() => {
  const table: Array<number> = [];
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table.push(c >>> 0);
  }
  return table;
})();

const crc32 = (bytes: Uint8Array): number => {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
};

const concatBytes = (parts: Array<Uint8Array>): Uint8Array => {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
};

const makePngChunk = (type: string, data: Uint8Array): Uint8Array => {
  const typeBytes = TEXT_ENCODER.encode(type);
  const lengthAndType = new Uint8Array(8);
  const view = new DataView(lengthAndType.buffer);
  view.setUint32(0, data.byteLength, false);
  lengthAndType.set(typeBytes, 4);

  const crcInput = concatBytes([typeBytes, data]);
  const crcBytes = new Uint8Array(4);
  new DataView(crcBytes.buffer).setUint32(0, crc32(crcInput), false);
  return concatBytes([lengthAndType, data, crcBytes]);
};

export interface SyntheticPngOptions {
  pattern?: 'gradient' | 'bands' | 'solid' | 'checkerboard';
  bandHeight?: number;
}

export const createPngFromRgba = (
  width: number,
  height: number,
  rgba: Uint8ClampedArray | Uint8Array,
  deflateLevel = 1,
): Uint8Array => {
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 6;

  const rowBytes = width * 4;
  const stride = 1 + rowBytes;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y += 1) {
    const dstStart = y * stride;
    raw[dstStart] = 0;
    const srcStart = y * rowBytes;
    raw.set(rgba.subarray(srcStart, srcStart + rowBytes), dstStart + 1);
  }
  const compressed = new Uint8Array(deflateSync(raw, { level: deflateLevel }));
  return concatBytes([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', new Uint8Array()),
  ]);
};

export const createSyntheticPng = (
  width: number,
  height: number,
  options?: SyntheticPngOptions,
): Uint8Array => {
  const pattern = options?.pattern ?? 'gradient';
  const bandHeight = options?.bandHeight ?? UPLOAD_LIMITS.MAX_LONG_STRIP_SLICE_HEIGHT;
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 4;
  const raw = new Uint8Array(stride * height);

  if (pattern === 'bands') {
    const bandPalette: Array<[number, number, number]> = [
      [220, 60, 60],
      [60, 180, 75],
      [65, 105, 225],
      [240, 180, 40],
      [160, 70, 210],
    ];
    const bandRows = bandPalette.map(([r, g, b]) => {
      const row = new Uint8Array(stride);
      row[0] = 0;
      for (let x = 0; x < width; x += 1) {
        const px = 1 + x * 4;
        row[px] = r;
        row[px + 1] = g;
        row[px + 2] = b;
        row[px + 3] = 255;
      }
      return row;
    });
    for (let y = 0; y < height; y += 1) {
      const rowTemplate = bandRows[Math.floor(y / bandHeight) % bandRows.length];
      if (rowTemplate !== undefined) {
        raw.set(rowTemplate, y * stride);
      }
    }
  } else if (pattern === 'checkerboard') {
    const evenRow = new Uint8Array(stride);
    const oddRow = new Uint8Array(stride);
    for (let x = 0; x < width; x += 1) {
      const px = 1 + x * 4;
      const evenVal = (x & 1) === 0 ? 0 : 255;
      const oddVal = (x & 1) === 0 ? 255 : 0;
      evenRow[px] = evenVal;
      evenRow[px + 1] = evenVal;
      evenRow[px + 2] = evenVal;
      evenRow[px + 3] = 255;
      oddRow[px] = oddVal;
      oddRow[px + 1] = oddVal;
      oddRow[px + 2] = oddVal;
      oddRow[px + 3] = 255;
    }
    for (let y = 0; y < height; y += 1) {
      raw.set((y & 1) === 0 ? evenRow : oddRow, y * stride);
    }
  } else if (pattern === 'solid') {
    const solidRow = new Uint8Array(stride);
    for (let x = 0; x < width; x += 1) {
      const px = 1 + x * 4;
      solidRow[px] = 153;
      solidRow[px + 1] = 104;
      solidRow[px + 2] = 102;
      solidRow[px + 3] = 255;
    }
    for (let y = 0; y < height; y += 1) {
      raw.set(solidRow, y * stride);
    }
  } else {
    for (let y = 0; y < height; y += 1) {
      const rowStart = y * stride;
      raw[rowStart] = 0;
      for (let x = 0; x < width; x += 1) {
        const px = rowStart + 1 + x * 4;
        raw[px] = (x * 7 + y * 3) & 0xff;
        raw[px + 1] = (x * 5 + y * 11) & 0xff;
        raw[px + 2] = ((x ^ y) * 13) & 0xff;
        raw[px + 3] = 255;
      }
    }
  }

  const compressed = new Uint8Array(
    deflateSync(raw, { level: pattern === 'checkerboard' ? 9 : 1 }),
  );
  return concatBytes([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', new Uint8Array()),
  ]);
};

// 标准 8x8 灰阶基线 JFIF JPEG（合法 SOI/APP0/DQT/SOF0/DHT/SOS/EOI，可被 file-type 与 @jsquash/jpeg 解码）
const MINIMAL_BASELINE_JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, 0x08, 0x06, 0x06, 0x07, 0x06, 0x05, 0x08,
  0x07, 0x07, 0x07, 0x09, 0x09, 0x08, 0x0a, 0x0c, 0x14, 0x0d, 0x0c, 0x0b, 0x0b, 0x0c, 0x19, 0x12,
  0x13, 0x0f, 0x14, 0x1d, 0x1a, 0x1f, 0x1e, 0x1d, 0x1a, 0x1c, 0x1c, 0x20, 0x24, 0x2e, 0x27, 0x20,
  0x22, 0x2c, 0x23, 0x1c, 0x1c, 0x28, 0x37, 0x29, 0x2c, 0x30, 0x31, 0x34, 0x34, 0x34, 0x1f, 0x27,
  0x39, 0x3d, 0x38, 0x32, 0x3c, 0x2e, 0x33, 0x34, 0x32, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x08,
  0x00, 0x08, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x14, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xc4, 0x00, 0x14,
  0x10, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x37, 0xff, 0xd9,
]);

export const createSyntheticJpeg = (): Uint8Array => new Uint8Array(MINIMAL_BASELINE_JPEG_BYTES);

// 最小合法动图 GIF89a（含 2 帧图形控制扩展），可被 file-type 与 probeImageDimensions 识别
export const createSyntheticGif = (width = 16, height = 16): Uint8Array => {
  const bytes = new Uint8Array([
    0x47,
    0x49,
    0x46,
    0x38,
    0x39,
    0x61, // GIF89a
    width & 0xff,
    (width >> 8) & 0xff,
    height & 0xff,
    (height >> 8) & 0xff,
    0x80, // GCT flag, 2 colors
    0x00,
    0x00,
    0xff,
    0x00,
    0x00, // color 0
    0x00,
    0x00,
    0xff, // color 1
    // Frame 1 (1x1)
    0x21,
    0xf9,
    0x04,
    0x04,
    0x0a,
    0x00,
    0x00,
    0x00,
    0x2c,
    0x00,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    0x01,
    0x00,
    0x00,
    0x02,
    0x02,
    0x44,
    0x01,
    0x00,
    // Frame 2 (1x1)
    0x21,
    0xf9,
    0x04,
    0x04,
    0x0a,
    0x00,
    0x00,
    0x00,
    0x2c,
    0x00,
    0x00,
    0x00,
    0x00,
    0x01,
    0x00,
    0x01,
    0x00,
    0x00,
    0x02,
    0x02,
    0x4c,
    0x01,
    0x00,
    0x3b, // trailer
  ]);
  return bytes;
};

// 最小合法动图 WebP（RIFF + WEBP + VP8X，标志位含 0x02 Animation）
export const createAnimatedWebpFixture = (width = 24, height = 24): Uint8Array => {
  const bytes = new Uint8Array(30);
  bytes.set(TEXT_ENCODER.encode('RIFF'), 0);
  new DataView(bytes.buffer).setUint32(4, 22, true);
  bytes.set(TEXT_ENCODER.encode('WEBP'), 8);
  bytes.set(TEXT_ENCODER.encode('VP8X'), 12);
  new DataView(bytes.buffer).setUint32(16, 10, true);
  bytes[20] = 0x02;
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

export interface RawZipEntrySpec {
  name?: string;
  rawNameBytes?: Uint8Array;
  data: Uint8Array;
  compression?: 'store' | 'deflate';
  utf8Flag?: boolean;
  unicodePathExtra?: string;
  encryptedFlag?: boolean;
  declaredUncompressedSizeOverride?: number;
}

const buildUnicodePathExtraField = (rawNameBytes: Uint8Array, unicodeName: string): Uint8Array => {
  const utf8Name = TEXT_ENCODER.encode(unicodeName);
  const payloadSize = 1 + 4 + utf8Name.byteLength;
  const field = new Uint8Array(4 + payloadSize);
  const view = new DataView(field.buffer);
  view.setUint16(0, 0x7075, true);
  view.setUint16(2, payloadSize, true);
  field[4] = 1; // Info-ZIP version 1
  view.setUint32(5, crc32(rawNameBytes), true);
  field.set(utf8Name, 9);
  return field;
};

export const buildRawZip = (entries: Array<RawZipEntrySpec>): Uint8Array => {
  const localParts: Array<Uint8Array> = [];
  const centralParts: Array<Uint8Array> = [];
  let offset = 0;

  for (const entry of entries) {
    const rawName = entry.rawNameBytes ?? TEXT_ENCODER.encode(entry.name ?? '');
    const compression = entry.compression ?? 'store';
    const compressionMethod = compression === 'deflate' ? 8 : 0;
    const payload =
      compression === 'deflate' ? new Uint8Array(deflateRawSync(entry.data)) : entry.data;
    const dataCrc = crc32(entry.data);
    const uncompressedSize = entry.declaredUncompressedSizeOverride ?? entry.data.byteLength;
    const compressedSize = payload.byteLength;

    let flags = 0;
    if (entry.utf8Flag ?? entry.rawNameBytes === undefined) {
      flags |= 0x0800;
    }
    if (entry.encryptedFlag) {
      flags |= 0x0001;
    }

    const extra =
      entry.unicodePathExtra !== undefined
        ? buildUnicodePathExtraField(rawName, entry.unicodePathExtra)
        : new Uint8Array();

    const localHeader = new Uint8Array(30);
    const localView = new DataView(localHeader.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, flags, true);
    localView.setUint16(8, compressionMethod, true);
    localView.setUint16(10, 0, true);
    localView.setUint16(12, 0, true);
    localView.setUint32(14, dataCrc, true);
    localView.setUint32(18, compressedSize, true);
    localView.setUint32(22, uncompressedSize, true);
    localView.setUint16(26, rawName.byteLength, true);
    localView.setUint16(28, extra.byteLength, true);

    localParts.push(localHeader, rawName, extra, payload);

    const centralHeader = new Uint8Array(46);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, flags, true);
    centralView.setUint16(10, compressionMethod, true);
    centralView.setUint16(12, 0, true);
    centralView.setUint16(14, 0, true);
    centralView.setUint32(16, dataCrc, true);
    centralView.setUint32(20, compressedSize, true);
    centralView.setUint32(24, uncompressedSize, true);
    centralView.setUint16(28, rawName.byteLength, true);
    centralView.setUint16(30, extra.byteLength, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, offset, true);

    centralParts.push(centralHeader, rawName, extra);
    offset += localHeader.byteLength + rawName.byteLength + extra.byteLength + payload.byteLength;
  }

  const centralDirectory = concatBytes(centralParts);
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true);
  eocdView.setUint16(4, 0, true);
  eocdView.setUint16(6, 0, true);
  eocdView.setUint16(8, entries.length, true);
  eocdView.setUint16(10, entries.length, true);
  eocdView.setUint32(12, centralDirectory.byteLength, true);
  eocdView.setUint32(16, offset, true);
  eocdView.setUint16(20, 0, true);

  return concatBytes([...localParts, centralDirectory, eocd]);
};

export const createFileFromBytes = (
  bytes: Uint8Array,
  name: string,
  options?: { type?: string; relativePath?: string },
): File => {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const file = new File([copy], name, {
    type: options?.type ?? 'application/octet-stream',
  });
  if (options?.relativePath !== undefined) {
    Object.defineProperty(file, 'webkitRelativePath', {
      value: options.relativePath,
      configurable: true,
    });
  }
  return file;
};

export const encodeUtf16LeWithBom = (text: string): Uint8Array => {
  const out = new Uint8Array(2 + text.length * 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  const view = new DataView(out.buffer);
  for (let index = 0; index < text.length; index += 1) {
    view.setUint16(2 + index * 2, text.charCodeAt(index), true);
  }
  return out;
};

// "999P-胡桃.jpg" 裸 GB18030 字节
const RAW_GB18030_TAIL_PAGE_NAME = new Uint8Array([
  0x39, 0x39, 0x39, 0x50, 0x2d, 0xba, 0xfa, 0xcc, 0xd2, 0x2e, 0x6a, 0x70, 0x67,
]);

// 样本 1：2 层 STORE Zip 套 Zip（UTF-8、0x7075、裸 GB18030、NFD、脏目录、OS 噪音与 999* 尾页）
export const createReleaseBundleZipFixture = (): File => {
  const pagePng = createSyntheticPng(32, 32);
  const tailJpeg = createSyntheticJpeg();

  // 子包 1：含 NFD 日文、单层包装目录、OS 噪音、裸 GB18030 999P-胡桃.jpg 与 999-Amor_.png
  const asciiDirPrefix = TEXT_ENCODER.encode('workA_01/');
  const rawGbPath = concatBytes([asciiDirPrefix, RAW_GB18030_TAIL_PAGE_NAME]);
  const innerZip1 = buildRawZip([
    { name: 'workA_01/001.png', data: pagePng },
    { name: 'workA_01/002.png', data: pagePng },
    { name: 'workA_01/999-Amor_.png', data: pagePng },
    { rawNameBytes: rawGbPath, utf8Flag: false, data: tailJpeg },
    { name: '__MACOSX/._001.png', data: new Uint8Array([1, 2, 3]) },
    { name: 'workA_01/.DS_Store', data: new Uint8Array([4, 5, 6]) },
  ]);

  // 子包 2：Info-ZIP 0x7075 Unicode Path 扩展字段 + 脏目录穿透
  const innerZip2 = buildRawZip([
    { name: '车旅 23话 嵌字/01.png', data: pagePng },
    { name: '车旅 23话 嵌字/02.png', data: pagePng },
  ]);

  // 子包 3：待反选跳过的子包 + Thumbs.db
  const innerZip3 = buildRawZip([
    { name: '【改待审】撿垃圾36/001.png', data: pagePng },
    { name: '【改待审】撿垃圾36/Thumbs.db', data: new Uint8Array([9, 9]) },
  ]);

  const outerZip = buildRawZip([
    {
      name: '[汉化工房九九组][くす\u3099しろ] 作品A 01话.zip',
      data: innerZip1,
      compression: 'store',
    },
    {
      rawNameBytes: TEXT_ENCODER.encode('fallback_ascii_23.zip'),
      utf8Flag: false,
      unicodePathExtra: '[九九组] 车旅 23话 嵌字.zip',
      data: innerZip2,
      compression: 'store',
    },
    {
      name: '[九九组] 捡垃圾 36话.zip',
      data: innerZip3,
      compression: 'store',
    },
    {
      name: '.DS_Store',
      data: new Uint8Array([7, 8]),
      compression: 'store',
    },
  ]);

  return createFileFromBytes(outerZip, '汉化工房九九组261202发布.zip', {
    type: 'application/zip',
  });
};

// 样本 2：UTF-16 LE BOM + CRLF + \u3000 中文数字乱序小说包
export const createUtf16NovelBundleFixture = (): File => {
  const chapters: Array<[string, string]> = [
    ['第二十二章.txt', '\u3000\u3000终局之夜降临。\r\n\r\n\u3000\u3000月光照亮了塔顶。'],
    ['第一章.txt', '\u3000\u3000吸血鬼小姐推开了古堡的大门。\r\n\u3000\u3000故事由此开始。'],
    ['第十章.txt', '\u3000\u3000十日之约已经过半。\r\n\u3000\u3000众人齐聚大厅。'],
    ['第二章.txt', '\u3000\u3000次日清晨的微风轻拂。\r\n\u3000\u3000茶杯尚有余温。'],
    ['（番外）-第一卷-第一章.txt', '\u3000\u3000午后茶话会番外篇。'],
  ];

  const zipBytes = buildRawZip(
    chapters.map(([name, text]) => ({
      name,
      data: encodeUtf16LeWithBom(text),
      compression: 'deflate',
    })),
  );
  return createFileFromBytes(zipBytes, '吸血鬼小姐的终极修罗场.zip', {
    type: 'application/zip',
  });
};

// 样本 4：含插图 DOCX（含 <w:t>001</w:t> 防强转、多 <w:r> 空格保留、表格文本与 2 张 PNG 插图）
export const createIllustratedDocxFixture = (fileName = '第一章.docx'): File => {
  const img1 = createSyntheticPng(16, 16);
  const img2 = createSyntheticPng(20, 12);

  const documentXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">',
    '  <w:body>',
    '    <w:p><w:r><w:t>001</w:t></w:r></w:p>',
    '    <w:p><w:r><w:t xml:space="preserve">Hello </w:t></w:r><w:r><w:t>World</w:t></w:r></w:p>',
    '    <w:p><w:r><w:drawing><a:blip r:embed="rId1"/></w:drawing></w:r></w:p>',
    '    <w:tbl><w:tr><w:tc><w:p><w:r><w:t>表格段落内容</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
    '    <w:p><w:r><w:drawing><a:blip r:embed="rId2"/></w:drawing></w:r></w:p>',
    '  </w:body>',
    '</w:document>',
  ].join('\n');

  const relsXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>',
    '  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image2.png"/>',
    '</Relationships>',
  ].join('\n');

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';

  const docxBytes = buildRawZip([
    { name: '[Content_Types].xml', data: TEXT_ENCODER.encode(contentTypesXml) },
    { name: 'word/document.xml', data: TEXT_ENCODER.encode(documentXml) },
    { name: 'word/_rels/document.xml.rels', data: TEXT_ENCODER.encode(relsXml) },
    { name: 'word/media/image1.png', data: img1 },
    { name: 'word/media/image2.png', data: img2 },
  ]);

  return createFileFromBytes(docxBytes, fileName, {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
};

// 样本 3：同章 .txt + .docx 双格式冲突
export const createDualFormatConflictFixture = (): Array<File> => [
  createFileFromBytes(TEXT_ENCODER.encode('第一章纯文本版本内容。'), '第一章.txt', {
    type: 'text/plain',
  }),
  createIllustratedDocxFixture('第一章.docx'),
  createFileFromBytes(TEXT_ENCODER.encode('第二章独立文本内容。'), '第二章.txt', {
    type: 'text/plain',
  }),
];

// 样本 5：含 spine 顺序与插图的 EPUB
export const createIllustratedEpubFixture = (fileName = '轻小说合集.epub'): File => {
  const fig1 = createSyntheticPng(24, 24);
  const containerXml =
    '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>';
  const opfXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<package xmlns="http://www.idpf.org/2007/opf" version="3.0">',
    '  <manifest>',
    '    <item id="sec2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>',
    '    <item id="sec1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>',
    '    <item id="img1" href="images/fig1.png" media-type="image/png"/>',
    '  </manifest>',
    '  <spine>',
    '    <itemref idref="sec1"/>',
    '    <itemref idref="sec2"/>',
    '  </spine>',
    '</package>',
  ].join('\n');

  const ch1Xhtml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<html xmlns="http://www.w3.org/1999/xhtml">',
    '  <head><title>不应该进入正文的标题</title><style>body{color:red;}</style></head>',
    '  <body>',
    '    <script>console.log("ignore")</script>',
    '    <p>第一幕正文段落。</p>',
    '    <div><img src="../images/fig1.png" alt="插图"/></div>',
    '  </body>',
    '</html>',
  ].join('\n');

  const ch2Xhtml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<html xmlns="http://www.w3.org/1999/xhtml">',
    '  <body><p>第二幕收束段落。</p></body>',
    '</html>',
  ].join('\n');

  const epubBytes = buildRawZip([
    { name: 'mimetype', data: TEXT_ENCODER.encode('application/epub+zip'), compression: 'store' },
    { name: 'META-INF/container.xml', data: TEXT_ENCODER.encode(containerXml) },
    { name: 'OEBPS/content.opf', data: TEXT_ENCODER.encode(opfXml) },
    { name: 'OEBPS/text/ch1.xhtml', data: TEXT_ENCODER.encode(ch1Xhtml) },
    { name: 'OEBPS/text/ch2.xhtml', data: TEXT_ENCODER.encode(ch2Xhtml) },
    { name: 'OEBPS/images/fig1.png', data: fig1 },
  ]);

  return createFileFromBytes(epubBytes, fileName, { type: 'application/epub+zip' });
};

// 样本 6a：单文件长篇 TXT（支持正则分章预览与动态改规则）
export const createLongTxtFixture = (fileName = '长篇连载合集.txt'): File => {
  const content = [
    '第一章 初遇',
    '\u3000\u3000这是第一章的正文内容，包含充足文字。',
    '',
    '第二章 冲突',
    '\u3000\u3000这是第二章的正文内容，剧情推进。',
    '',
    '### 自定义分割第三节',
    '\u3000\u3000用于测试自定义正则分章。',
  ].join('\r\n');
  return createFileFromBytes(encodeUtf16LeWithBom(content), fileName, { type: 'text/plain' });
};

let cachedLongStripPngBytes: Uint8Array | null = null;

// 样本 6b：1000x20000 超长条漫合法 PNG
export const createLongStripPngFixture = (fileName = '001_long_strip.png'): File => {
  cachedLongStripPngBytes ??= createSyntheticPng(1000, 20_000, {
    pattern: 'bands',
    bandHeight: 4000,
  });
  return createFileFromBytes(cachedLongStripPngBytes, fileName, { type: 'image/png' });
};

// 样本 7：全部 Fail-Fast 违规输入夹具
export const createThreeLevelNestedZipFixture = (): File => {
  const level3 = buildRawZip([{ name: '001.png', data: createSyntheticPng(8, 8) }]);
  const level2 = buildRawZip([{ name: 'level3.zip', data: level3 }]);
  const level1 = buildRawZip([{ name: 'level2.zip', data: level2 }]);
  return createFileFromBytes(level1, 'nested-3-levels.zip', { type: 'application/zip' });
};

export const createFakeRarAsZipFixture = (): File => {
  const rar5Magic = new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00, 0x00, 0x00]);
  return createFileFromBytes(rar5Magic, 'disguised-rar.zip', { type: 'application/zip' });
};

export const createFake7zAsZipFixture = (): File => {
  const sevenZMagic = new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00, 0x04, 0x00, 0x00]);
  return createFileFromBytes(sevenZMagic, 'disguised-7z.zip', { type: 'application/zip' });
};

export const createZipBombFixture = (): File => {
  const bombBytes = buildRawZip([
    {
      name: 'bomb.png',
      data: createSyntheticPng(8, 8),
      compression: 'deflate',
      declaredUncompressedSizeOverride: 3 * 1024 * 1024 * 1024,
    },
  ]);
  return createFileFromBytes(bombBytes, 'zip-bomb-3gb.zip', { type: 'application/zip' });
};

export const createHighRatioZipBombFixture = (): File => {
  const bombBytes = buildRawZip([
    {
      name: 'ratio-bomb.png',
      data: createSyntheticPng(8, 8),
      compression: 'deflate',
      declaredUncompressedSizeOverride: 50 * 1024 * 1024,
    },
  ]);
  return createFileFromBytes(bombBytes, 'zip-bomb-ratio.zip', { type: 'application/zip' });
};

export const createEncryptedZipFixture = (): File => {
  const encryptedBytes = buildRawZip([
    {
      name: '001.png',
      data: createSyntheticPng(8, 8),
      encryptedFlag: true,
    },
  ]);
  return createFileFromBytes(encryptedBytes, 'encrypted.zip', { type: 'application/zip' });
};
