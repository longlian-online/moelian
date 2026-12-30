/**
 * 零外部依赖的文件头魔数检测模块，运行于同构核心层。
 * 识别受支持的图片格式、常见压缩包及二进制容器，用于校验伪装扩展名。
 */

export interface DetectedMagicResult {
  ext: string;
  mime: string;
}

export interface BlobSliceLike {
  slice: (
    start?: number,
    end?: number,
  ) => {
    arrayBuffer: () => Promise<ArrayBuffer>;
  };
}

const MAGIC_PEEK_BYTES = 512;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff] as const;
const RAR_SIGNATURE = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07] as const;
const SEVEN_ZIP_SIGNATURE = [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c] as const;
const GZIP_SIGNATURE = [0x1f, 0x8b, 0x08] as const;
const BZIP2_SIGNATURE = [0x42, 0x5a, 0x68] as const;
const XZ_SIGNATURE = [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00] as const;
const ZSTD_SIGNATURE = [0x28, 0xb5, 0x2f, 0xfd] as const;
const CAB_SIGNATURE = [0x4d, 0x53, 0x43, 0x46] as const;
const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d] as const;
const WASM_SIGNATURE = [0x00, 0x61, 0x73, 0x6d] as const;
const ELF_SIGNATURE = [0x7f, 0x45, 0x4c, 0x46] as const;
const TAR_USTAR_OFFSET = 257;
const TAR_USTAR_SIGNATURE = [0x75, 0x73, 0x74, 0x61, 0x72] as const;
const VALID_BMP_DIB_HEADER_SIZES: ReadonlySet<number> = new Set([12, 40, 52, 56, 64, 108, 124]);

/** 校验字节数组指定偏移处是否完全匹配目标签名字节序列。 */
const hasBytesAt = (
  bytes: Uint8Array,
  offset: number,
  expected: ReadonlyArray<number>,
): boolean => {
  if (offset < 0 || bytes.byteLength < offset + expected.length) {
    return false;
  }
  for (let index = 0; index < expected.length; index += 1) {
    if (bytes[offset + index] !== expected[index]) {
      return false;
    }
  }
  return true;
};

/** 从字节数组指定偏移读取 4 字节 ASCII FourCC 标识。 */
const readFourCc = (bytes: Uint8Array, offset: number): string =>
  String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );

/** 按 BMP 文件头保留字段与合法 DIB 头长度校验位图，避免 "BM" 开头纯文本误判。 */
const isValidBmp = (bytes: Uint8Array): boolean => {
  if (bytes.byteLength < 26 || bytes[0] !== 0x42 || bytes[1] !== 0x4d) {
    return false;
  }
  if (bytes[6] !== 0 || bytes[7] !== 0 || bytes[8] !== 0 || bytes[9] !== 0) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return VALID_BMP_DIB_HEADER_SIZES.has(view.getUint32(14, true));
};

/** 解析 ISO BMFF ftyp 盒中的主/兼容品牌，区分 AVIF、HEIC 与 MP4 容器。 */
const detectIsoBmffMagic = (bytes: Uint8Array): DetectedMagicResult | null => {
  if (
    bytes.byteLength < 16 ||
    bytes[4] !== 0x66 ||
    bytes[5] !== 0x74 ||
    bytes[6] !== 0x79 ||
    bytes[7] !== 0x70
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const boxSize = Math.min(view.getUint32(0, false), bytes.byteLength);
  const brands: Array<string> = [readFourCc(bytes, 8)];
  for (let offset = 16; offset + 4 <= boxSize; offset += 4) {
    brands.push(readFourCc(bytes, offset));
  }
  if (brands.includes('avif') || brands.includes('avis')) {
    return { ext: 'avif', mime: 'image/avif' };
  }
  if (brands.includes('heic') || brands.includes('heix') || brands.includes('mif1')) {
    return { ext: 'heic', mime: 'image/heic' };
  }
  if (
    brands.includes('isom') ||
    brands.includes('mp41') ||
    brands.includes('mp42') ||
    brands.includes('M4V ')
  ) {
    return { ext: 'mp4', mime: 'video/mp4' };
  }
  return null;
};

/**
 * 按首部魔数识别受支持图片、归档与常见二进制容器，未命中返回 null。
 * 零外部依赖，依次匹配 PNG/JPEG/WebP/GIF/BMP/ISO BMFF/ZIP/归档与二进制格式。
 */
export const detectBufferMagic = (bytes: Uint8Array): DetectedMagicResult | null => {
  if (bytes.byteLength < 3) {
    return null;
  }
  if (hasBytesAt(bytes, 0, PNG_SIGNATURE)) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (hasBytesAt(bytes, 0, JPEG_SIGNATURE)) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }
  if (
    bytes.byteLength >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return { ext: 'gif', mime: 'image/gif' };
  }
  if (isValidBmp(bytes)) {
    return { ext: 'bmp', mime: 'image/bmp' };
  }
  const isoBmff = detectIsoBmffMagic(bytes);
  if (isoBmff !== null) {
    return isoBmff;
  }
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  ) {
    return { ext: 'zip', mime: 'application/zip' };
  }
  if (hasBytesAt(bytes, 0, RAR_SIGNATURE)) {
    return { ext: 'rar', mime: 'application/x-rar-compressed' };
  }
  if (hasBytesAt(bytes, 0, SEVEN_ZIP_SIGNATURE)) {
    return { ext: '7z', mime: 'application/x-7z-compressed' };
  }
  if (hasBytesAt(bytes, 0, GZIP_SIGNATURE)) {
    return { ext: 'gz', mime: 'application/gzip' };
  }
  if (hasBytesAt(bytes, 0, BZIP2_SIGNATURE)) {
    return { ext: 'bz2', mime: 'application/x-bzip2' };
  }
  if (hasBytesAt(bytes, 0, XZ_SIGNATURE)) {
    return { ext: 'xz', mime: 'application/x-xz' };
  }
  if (hasBytesAt(bytes, 0, ZSTD_SIGNATURE)) {
    return { ext: 'zst', mime: 'application/zstd' };
  }
  if (hasBytesAt(bytes, 0, CAB_SIGNATURE)) {
    return { ext: 'cab', mime: 'application/vnd.ms-cab-compressed' };
  }
  if (hasBytesAt(bytes, TAR_USTAR_OFFSET, TAR_USTAR_SIGNATURE)) {
    return { ext: 'tar', mime: 'application/x-tar' };
  }
  if (hasBytesAt(bytes, 0, PDF_SIGNATURE)) {
    return { ext: 'pdf', mime: 'application/pdf' };
  }
  if (hasBytesAt(bytes, 0, WASM_SIGNATURE)) {
    return { ext: 'wasm', mime: 'application/wasm' };
  }
  if (hasBytesAt(bytes, 0, ELF_SIGNATURE)) {
    return { ext: 'elf', mime: 'application/x-elf' };
  }
  return null;
};

/** 仅读取 Blob 前 512 字节头部并委托 detectBufferMagic 识别真实格式。 */
export const detectBlobMagic = async (blob: BlobSliceLike): Promise<DetectedMagicResult | null> => {
  const head = new Uint8Array(await blob.slice(0, MAGIC_PEEK_BYTES).arrayBuffer());
  return detectBufferMagic(head);
};
