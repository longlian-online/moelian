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

export const MAGIC_PEEK_BYTES = 64;
export const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff] as const;
const RAR_SIGNATURE = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07] as const;
const SEVEN_ZIP_SIGNATURE = [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c] as const;
const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d] as const;
const VALID_BMP_DIB_HEADER_SIZES: ReadonlySet<number> = new Set([12, 40, 52, 56, 64, 108, 124]);

export const hasBytesAt = (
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

const readFourCc = (bytes: Uint8Array, offset: number): string =>
  String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );

// 额外校验保留字节与 DIB 头长度，防止以 "BM" 开头的纯文本被误判为 BMP。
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
  return null;
};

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
  if (hasBytesAt(bytes, 0, PDF_SIGNATURE)) {
    return { ext: 'pdf', mime: 'application/pdf' };
  }
  return null;
};

export const detectBlobMagic = async (blob: BlobSliceLike): Promise<DetectedMagicResult | null> => {
  const head = new Uint8Array(await blob.slice(0, MAGIC_PEEK_BYTES).arrayBuffer());
  return detectBufferMagic(head);
};
