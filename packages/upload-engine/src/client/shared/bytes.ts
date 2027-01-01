// 返回与视图长度精确一致的独立 ArrayBuffer，避免子切片偏移干扰 WASM/Blob 读取。
export const toExactArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
};

export const toBlobFromBytes = (bytes: Uint8Array, mimeType: string): Blob =>
  new Blob([toExactArrayBuffer(bytes)], { type: mimeType });
