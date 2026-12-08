import { access, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

import { countNovelWords, NOVEL_INDEX_FILENAME } from '@moelian/contracts/common';
import type { NovelIndexBlock } from '@moelian/contracts/common';

type RgbColor = readonly [number, number, number];
type CoverPalette = readonly [RgbColor, RgbColor, RgbColor, RgbColor];

export interface SeedAssetFile {
  readonly key: string;
  readonly content: Buffer;
  readonly size: number;
}

export interface SeedMangaChapterAsset {
  readonly prefix: string;
  readonly files: ReadonlyArray<SeedAssetFile>;
  readonly pageCount: number;
  readonly totalBytes: number;
}

export interface SeedNovelChapterAsset {
  readonly prefix: string;
  readonly files: ReadonlyArray<SeedAssetFile>;
  readonly wordCount: number;
  readonly totalBytes: number;
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const COVER_PALETTES: ReadonlyArray<CoverPalette> = [
  [
    [242, 232, 224],
    [153, 104, 102],
    [198, 141, 133],
    [252, 248, 244],
  ],
  [
    [233, 236, 228],
    [108, 130, 114],
    [154, 174, 158],
    [250, 251, 247],
  ],
  [
    [234, 232, 242],
    [116, 112, 144],
    [162, 156, 188],
    [248, 247, 252],
  ],
  [
    [244, 238, 224],
    [164, 128, 86],
    [208, 174, 128],
    [253, 250, 244],
  ],
  [
    [228, 236, 242],
    [94, 124, 148],
    [144, 172, 194],
    [247, 250, 253],
  ],
  [
    [244, 228, 232],
    [166, 98, 116],
    [212, 148, 164],
    [253, 247, 249],
  ],
  [
    [236, 232, 224],
    [122, 108, 96],
    [172, 158, 144],
    [250, 248, 244],
  ],
  [
    [230, 240, 238],
    [88, 134, 128],
    [140, 182, 176],
    [247, 252, 251],
  ],
];

const MANGA_TINTS: ReadonlyArray<RgbColor> = [
  [219, 186, 179],
  [206, 179, 170],
  [214, 198, 178],
  [196, 192, 214],
  [188, 206, 198],
  [194, 206, 222],
];

const AVATAR_PALETTES: ReadonlyArray<readonly [RgbColor, RgbColor, RgbColor]> = [
  [
    [244, 234, 228],
    [153, 104, 102],
    [206, 156, 148],
  ],
  [
    [232, 238, 232],
    [104, 132, 114],
    [156, 182, 164],
  ],
  [
    [232, 234, 244],
    [110, 116, 152],
    [164, 170, 204],
  ],
];

const buildCrc32Table = (): Uint32Array => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let bit = 0; bit < 8; bit += 1) {
      c = (c & 1) === 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
};

const CRC32_TABLE = buildCrc32Table();

const crc32 = (buffer: Buffer): number => {
  let crc = 0xff_ff_ff_ff;
  for (const byte of buffer) {
    crc = (CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xff_ff_ff_ff) >>> 0;
};

const makePngChunk = (type: string, data: Buffer): Buffer => {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.allocUnsafe(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
};

const encodeIndexedPng = (
  width: number,
  height: number,
  palette: ReadonlyArray<RgbColor>,
  paintPixelIndex: (x: number, y: number) => number,
): Buffer => {
  const stride = width + 1;
  const raw = Buffer.allocUnsafe(stride * height);
  const prevRow = new Uint8Array(width);
  const currRow = new Uint8Array(width);

  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    // 使用 PNG Up 过滤器（类型 2）让重复扫描行归零，800x1150 漫画页压缩后仅约 1 KB。
    const useUpFilter = y > 0;
    raw[rowStart] = useUpFilter ? 2 : 0;
    for (let x = 0; x < width; x += 1) {
      const idx = paintPixelIndex(x, y);
      currRow[x] = idx;
      raw[rowStart + 1 + x] = useUpFilter ? (idx - (prevRow[x] ?? 0)) & 0xff : idx;
    }
    prevRow.set(currRow);
  }

  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 3;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const plte = Buffer.allocUnsafe(palette.length * 3);
  palette.forEach(([r, g, b], index) => {
    plte[index * 3] = r;
    plte[index * 3 + 1] = g;
    plte[index * 3 + 2] = b;
  });

  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    PNG_SIGNATURE,
    makePngChunk('IHDR', ihdr),
    makePngChunk('PLTE', plte),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
};

// 生成 278x400 精准书封比例样板图（含书脊、内框与暖调色带，压缩后不足 1 KB）。
const renderCoverPng = (palette: CoverPalette, bandOffset: number): Buffer =>
  encodeIndexedPng(278, 400, palette, (x, y) => {
    if (x < 18) return 1;
    if (x < 22) return 2;
    if (y >= 46 && y <= 354 && x >= 42 && x <= 252) {
      const isBorder = y <= 49 || y >= 351 || x <= 45 || x >= 249;
      if (isBorder) return 2;
      const bandTop = 236 + bandOffset;
      if (y >= bandTop && y <= bandTop + 68 && x >= 66 && x <= 228) return 2;
      if (y >= 88 && y <= 194 && x >= 66 && x <= 228) return 3;
    }
    return 0;
  });

const renderAvatarPng = (palette: readonly [RgbColor, RgbColor, RgbColor]): Buffer =>
  encodeIndexedPng(128, 128, palette, (x, y) => {
    const dx = x - 64;
    const dy = y - 50;
    if (dx * dx + dy * dy <= 22 * 22) return 1;
    const sx = x - 64;
    const sy = y - 116;
    if (sx * sx + sy * sy <= 42 * 42) return 2;
    return 0;
  });

// 生成 800x1150 漫画样板页，按页序变换分镜矩形排布便于在阅读器与预览中直观区分页次。
const renderMangaPagePng = (pageIndex: number, tint: RgbColor): Buffer => {
  const palette: ReadonlyArray<RgbColor> = [[249, 246, 240], [62, 54, 50], [238, 232, 224], tint];
  const splitY = 390 + (pageIndex % 3) * 70;
  const splitX = 330 + (pageIndex % 2) * 140;

  return encodeIndexedPng(800, 1150, palette, (x, y) => {
    if (x < 44 || x > 756 || y < 56 || y > 1094) return 0;

    const topPanel = y >= 56 && y <= splitY;
    const midPanel = y >= splitY + 28 && y <= 780;
    const bottomPanel = y >= 808 && y <= 1094;

    if (topPanel) {
      if (x <= 50 || x >= 750 || y <= 62 || y >= splitY - 6) return 1;
      return y < splitY - 90 ? 3 : 2;
    }
    if (midPanel) {
      if (x >= splitX - 12 && x <= splitX + 12) return 0;
      const inLeft = x < splitX - 12;
      const onBorder = inLeft
        ? x <= 50 || x >= splitX - 18 || y <= splitY + 34 || y >= 774
        : x <= splitX + 18 || x >= 750 || y <= splitY + 34 || y >= 774;
      if (onBorder) return 1;
      return inLeft ? 2 : 3;
    }
    if (bottomPanel) {
      if (x <= 50 || x >= 750 || y <= 814 || y >= 1088) return 1;
      return x > 420 ? 3 : 2;
    }
    return 0;
  });
};

const renderIllustrationPng = (): Buffer => {
  const palette: ReadonlyArray<RgbColor> = [
    [235, 222, 212],
    [204, 155, 143],
    [139, 101, 96],
    [108, 76, 72],
  ];
  return encodeIndexedPng(640, 420, palette, (x, y) => {
    if (x < 12 || x > 628 || y < 12 || y > 408) return 3;
    if (y > 290) return 2;
    if (y > 210) return 1;
    return 0;
  });
};

const makeAsset = (key: string, content: Buffer): SeedAssetFile => ({
  key,
  content,
  size: content.byteLength,
});

// 惰性缓存程序化模板字节，避免为数十部作品与上百话重复执行 PNG 压缩。
let cachedTemplates: {
  readonly covers: ReadonlyArray<Buffer>;
  readonly avatars: ReadonlyArray<Buffer>;
  readonly mangaPages: ReadonlyArray<Buffer>;
  readonly illustration: Buffer;
} | null = null;

const getTemplates = () => {
  if (cachedTemplates !== null) {
    return cachedTemplates;
  }
  const covers = COVER_PALETTES.map((palette, index) =>
    renderCoverPng(palette, (index % 3) * 14 - 14),
  );
  const avatars = AVATAR_PALETTES.map((palette) => renderAvatarPng(palette));
  const mangaPages = MANGA_TINTS.map((tint, index) => renderMangaPagePng(index + 1, tint));
  const illustration = renderIllustrationPng();
  cachedTemplates = { covers, avatars, mangaPages, illustration };
  return cachedTemplates;
};

export const createCoverAsset = (key: string, variantIndex: number): SeedAssetFile => {
  const { covers } = getTemplates();
  const buffer = covers[variantIndex % covers.length] ?? covers[0];
  if (!buffer) {
    throw new Error('Missing cover PNG template');
  }
  return makeAsset(key, buffer);
};

export const createAvatarAsset = (key: string, variantIndex: number): SeedAssetFile => {
  const { avatars } = getTemplates();
  const buffer = avatars[variantIndex % avatars.length] ?? avatars[0];
  if (!buffer) {
    throw new Error('Missing avatar PNG template');
  }
  return makeAsset(key, buffer);
};

export const createMangaChapterAsset = (
  prefix: string,
  pageCount: number,
  variantOffset: number,
): SeedMangaChapterAsset => {
  const { mangaPages } = getTemplates();
  const files = Array.from({ length: pageCount }, (_, index) => {
    const fileName = `${String(index + 1).padStart(6, '0')}.png`;
    const buffer = mangaPages[(variantOffset + index) % mangaPages.length] ?? mangaPages[0];
    if (!buffer) {
      throw new Error('Missing manga page PNG template');
    }
    return makeAsset(`${prefix}${fileName}`, buffer);
  });
  return {
    prefix,
    files,
    pageCount,
    totalBytes: files.reduce((sum, file) => sum + file.size, 0),
  };
};

export const createNovelChapterAsset = (
  prefix: string,
  blocks: ReadonlyArray<NovelIndexBlock>,
  illustrationNames: ReadonlyArray<string> = [],
): SeedNovelChapterAsset => {
  const { illustration } = getTemplates();
  const indexBuffer = Buffer.from(JSON.stringify(blocks), 'utf8');
  const extraFiles = illustrationNames.map((name) =>
    makeAsset(`${prefix}${name}.png`, illustration),
  );
  const files = [makeAsset(`${prefix}${NOVEL_INDEX_FILENAME}`, indexBuffer), ...extraFiles];
  return {
    prefix,
    files,
    wordCount: countNovelWords(blocks),
    totalBytes: files.reduce((sum, file) => sum + file.size, 0),
  };
};

export const writeSeedAssets = async (
  storageDir: string,
  files: ReadonlyArray<SeedAssetFile>,
  options?: { readonly overwrite?: boolean },
): Promise<void> => {
  const overwrite = options?.overwrite ?? true;
  const rootDir = resolve(storageDir);
  for (const file of files) {
    const targetPath = resolve(rootDir, file.key);
    if (!overwrite) {
      try {
        // oxlint-disable-next-line eslint/no-await-in-loop -- 顺序补齐缺失样板素材，避免并发创建同名目录竞态
        await access(targetPath);
        continue;
      } catch {
        // pass
      }
    }
    // oxlint-disable-next-line eslint/no-await-in-loop -- 顺序写入本地样板文件，保证目录创建无竞态
    await mkdir(dirname(targetPath), { recursive: true });
    // oxlint-disable-next-line eslint/no-await-in-loop -- 与 mkdir 顺序配对落盘
    await writeFile(targetPath, file.content);
  }
};
