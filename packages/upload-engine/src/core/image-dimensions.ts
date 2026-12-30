/**
 * 轻量图片文件头尺寸探测与动图 WebP 识别模块（无需解码整张图片像素）。
 * 支持 PNG、JPEG、WebP（VP8/VP8L/VP8X）、BMP 与 GIF 的快速宽高解析。
 */

export interface ImageDimensions {
  width: number;
  height: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/** 检查字节数组开头是否匹配指定前缀字节。 */
const hasPrefix = (bytes: Uint8Array, prefix: ReadonlyArray<number>): boolean => {
  if (bytes.byteLength < prefix.length) {
    return false;
  }
  for (let index = 0; index < prefix.length; index += 1) {
    if (bytes[index] !== prefix[index]) {
      return false;
    }
  }
  return true;
};

/** 按小端序读取 3 字节无符号整数（用于解析 WebP VP8X 宽高）。 */
const readUint24LE = (bytes: Uint8Array, offset: number): number =>
  (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16);

/** 从 PNG IHDR 块读取图片宽高。 */
const probePngDimensions = (bytes: Uint8Array): ImageDimensions | null => {
  if (
    bytes.byteLength < 24 ||
    !hasPrefix(bytes, PNG_SIGNATURE) ||
    bytes[12] !== 0x49 ||
    bytes[13] !== 0x48 ||
    bytes[14] !== 0x44 ||
    bytes[15] !== 0x52
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  return width > 0 && height > 0 ? { width, height } : null;
};

/** 从 GIF87a/GIF89a 逻辑屏描述符读取图片宽高。 */
const probeGifDimensions = (bytes: Uint8Array): ImageDimensions | null => {
  if (bytes.byteLength < 10) {
    return null;
  }
  if (
    bytes[0] !== 0x47 ||
    bytes[1] !== 0x49 ||
    bytes[2] !== 0x46 ||
    bytes[3] !== 0x38 ||
    (bytes[4] !== 0x37 && bytes[4] !== 0x39) ||
    bytes[5] !== 0x61
  ) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);
  return width > 0 && height > 0 ? { width, height } : null;
};

/** 从 BMP DIB 头（兼容 CORE 12 字节及 INFO 40+ 字节头）读取图片宽高。 */
const probeBmpDimensions = (bytes: Uint8Array): ImageDimensions | null => {
  if (bytes.byteLength < 26 || bytes[0] !== 0x42 || bytes[1] !== 0x4d) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dibHeaderSize = view.getUint32(14, true);
  if (dibHeaderSize === 12) {
    const width = view.getUint16(18, true);
    const height = view.getUint16(20, true);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (dibHeaderSize < 40) {
    return null;
  }
  const width = Math.abs(view.getInt32(18, true));
  const height = Math.abs(view.getInt32(22, true));
  return width > 0 && height > 0 ? { width, height } : null;
};

/** 校验字节数组是否具备合法 RIFF/WEBP 头部与最小长度。 */
const isWebpHeader = (bytes: Uint8Array): boolean =>
  bytes.byteLength >= 30 &&
  bytes[0] === 0x52 &&
  bytes[1] === 0x49 &&
  bytes[2] === 0x46 &&
  bytes[3] === 0x46 &&
  bytes[8] === 0x57 &&
  bytes[9] === 0x45 &&
  bytes[10] === 0x42 &&
  bytes[11] === 0x50;

/** 读取 WebP 主块 FourCC（VP8X / VP8  / VP8L）。 */
const readWebpChunkFourCc = (bytes: Uint8Array): string =>
  String.fromCharCode(bytes[12] ?? 0, bytes[13] ?? 0, bytes[14] ?? 0, bytes[15] ?? 0);

/** 检测 WebP 是否携带 VP8X Animation 标志位（RFC 9649 字节 20 bit 1）。 */
export const isAnimatedWebp = (bytes: Uint8Array): boolean =>
  isWebpHeader(bytes) && readWebpChunkFourCc(bytes) === 'VP8X' && ((bytes[20] ?? 0) & 0x02) !== 0;

/** 依次按 VP8X、有损 VP8 与无损 VP8L 块头解析 WebP 宽高。 */
const probeWebpDimensions = (bytes: Uint8Array): ImageDimensions | null => {
  if (!isWebpHeader(bytes)) {
    return null;
  }
  const chunk = readWebpChunkFourCc(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (chunk === 'VP8X') {
    const width = readUint24LE(bytes, 24) + 1;
    const height = readUint24LE(bytes, 27) + 1;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunk === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    const width = view.getUint16(26, true) & 0x3fff;
    const height = view.getUint16(28, true) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunk === 'VP8L' && bytes[20] === 0x2f) {
    const bits = view.getUint32(21, true);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
};

/** 判断 JPEG 标记字节是否为携带帧尺寸的 SOF 段。 */
const isJpegSofMarker = (marker: number): boolean =>
  (marker >= 0xc0 && marker <= 0xc3) ||
  (marker >= 0xc5 && marker <= 0xc7) ||
  (marker >= 0xc9 && marker <= 0xcb) ||
  (marker >= 0xcd && marker <= 0xcf);

/** 顺序扫描 JPEG 分段直到首个 SOF 段并提取图片宽高。 */
const probeJpegDimensions = (bytes: Uint8Array): ImageDimensions | null => {
  if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 4 <= bytes.byteLength) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < bytes.byteLength && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.byteLength) {
      break;
    }
    const marker = bytes[offset] ?? 0;
    offset += 1;
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (offset + 2 > bytes.byteLength) {
      break;
    }
    const segmentLength = view.getUint16(offset, false);
    if (segmentLength < 2 || offset + segmentLength > bytes.byteLength) {
      break;
    }
    if (isJpegSofMarker(marker) && offset + 7 <= bytes.byteLength) {
      const height = view.getUint16(offset + 3, false);
      const width = view.getUint16(offset + 5, false);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    offset += segmentLength;
  }
  return null;
};

/** 依次按 PNG/JPEG/WebP/BMP/GIF 头探测图片像素尺寸，无法识别时返回 null。 */
export const probeImageDimensions = (bytes: Uint8Array): ImageDimensions | null =>
  probePngDimensions(bytes) ??
  probeJpegDimensions(bytes) ??
  probeWebpDimensions(bytes) ??
  probeBmpDimensions(bytes) ??
  probeGifDimensions(bytes);
