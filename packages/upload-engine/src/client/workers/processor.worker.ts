import encode from '@jsquash/webp/encode';
import { BlobReader, TextWriter, ZipReader } from '@zip.js/zip.js';
import { expose } from 'comlink';

import type { ProcessorWorkerProbeApi, WasmWorkerProbeResult } from '../worker-probe-types.ts';

// TODO(upload-engine, Slice 3): 门禁 1 最小 Worker 探针，Slice 3 升级为正式预处理 Worker 后替换
const PROBE_IMAGE_SIZE = 64;
const PROBE_WEBP_QUALITY = 90;
const RGBA_CHANNELS = 4;
const MAX_CHANNEL_VALUE = 255;
const CHANNEL_MODULO = 256;
const WEBP_HEADER_MIN_BYTES = 12;
const WEBP_MAGIC_OFFSET = 8;
const RIFF_MAGIC = [0x52, 0x49, 0x46, 0x46] as const;
const WEBP_MAGIC = [0x57, 0x45, 0x42, 0x50] as const;

const hasByteSequenceAt = (
  bytes: Uint8Array,
  offset: number,
  expected: ReadonlyArray<number>,
): boolean => expected.every((byte, index) => bytes[offset + index] === byte);

const isValidWebpHeader = (bytes: Uint8Array): boolean =>
  bytes.byteLength >= WEBP_HEADER_MIN_BYTES &&
  hasByteSequenceAt(bytes, 0, RIFF_MAGIC) &&
  hasByteSequenceAt(bytes, WEBP_MAGIC_OFFSET, WEBP_MAGIC);

const createTestImageData = (width: number, height: number): ImageData => {
  const data = new Uint8ClampedArray(width * height * RGBA_CHANNELS);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * RGBA_CHANNELS;
      data[offset] = (x * RGBA_CHANNELS) % CHANNEL_MODULO;
      data[offset + 1] = (y * RGBA_CHANNELS) % CHANNEL_MODULO;
      data[offset + 2] = ((x + y) * 2) % CHANNEL_MODULO;
      data[offset + 3] = MAX_CHANNEL_VALUE;
    }
  }
  return new ImageData(data, width, height);
};

const probeZipAndWebp = async (zipBlob: Blob): Promise<WasmWorkerProbeResult> => {
  const reader = new ZipReader(new BlobReader(zipBlob), { useWebWorkers: false });
  try {
    const entries = await reader.getEntries();
    const firstFile = entries.find((entry) => !entry.directory);
    if (!firstFile) {
      throw new Error('Gate 1 probe ZIP contains no file entries.');
    }
    const extractedText = await firstFile.getData(new TextWriter('utf-8'));
    const webpBuffer = await encode(createTestImageData(PROBE_IMAGE_SIZE, PROBE_IMAGE_SIZE), {
      quality: PROBE_WEBP_QUALITY,
    });
    const webpBytes = new Uint8Array(webpBuffer);
    return {
      entryCount: entries.length,
      extractedName: firstFile.filename,
      extractedText,
      webpByteLength: webpBytes.byteLength,
      webpHeaderValid: isValidWebpHeader(webpBytes),
    };
  } finally {
    await reader.close();
  }
};

const workerApi: ProcessorWorkerProbeApi = {
  probeZipAndWebp,
};

expose(workerApi);
