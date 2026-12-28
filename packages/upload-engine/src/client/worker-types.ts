import type {
  MangaAllowedExt,
  NovelImageAllowedExt,
  NovelIndexBlock,
  NovelSourceExt,
  SingleAssetAllowedExt,
  UploadEngineCompressionProfileKey,
} from '@moelian/contracts/common';

import type { PixelCropArea, RightAngleRotation } from '../core/image-compression.ts';

type ImageTargetScope = 'manga' | 'novel-image' | 'single-asset';

export interface ImageCropTransform {
  crop: PixelCropArea;
  rotation?: RightAngleRotation;
}

export interface ProcessImageRequest {
  bytes: Uint8Array;
  fileName: string;
  scope: ImageTargetScope;
  profile: UploadEngineCompressionProfileKey;
  transform?: ImageCropTransform;
  allowSlicing: boolean;
  allowOriginalFallback?: boolean;
  maxOutputBytes: number;
}

export interface ProcessImageSlice {
  bytes: Uint8Array;
  ext: MangaAllowedExt | NovelImageAllowedExt | SingleAssetAllowedExt;
  mimeType: string;
  width: number;
  height: number;
  usedOriginal: boolean;
}

export interface ProcessImageResult {
  slices: Array<ProcessImageSlice>;
  originalWidth: number;
  originalHeight: number;
}

export interface ProcessNovelRequest {
  submission?: boolean;
  format: NovelSourceExt;
  bytes: Uint8Array;
  fileName: string;
}

export interface ProcessNovelImage {
  stem: string;
  storageName: string;
  ext: NovelImageAllowedExt;
  mimeType: string;
  bytes: Uint8Array;
  originalName: string;
  width?: number;
  height?: number;
}

export interface ProcessNovelResult {
  blocks: Array<NovelIndexBlock>;
  indexJsonBytes: Uint8Array;
  wordCount: number;
  images: Array<ProcessNovelImage>;
  detectedEncoding?: string;
}

export type EmscriptenCodecKind = 'webp-encode' | 'webp-decode' | 'jpeg-decode';

export interface EmscriptenCodecInitOptions {
  locateFile?: (path: string, prefix?: string) => string;
  instantiateWasm?: (
    imports: WebAssembly.Imports,
    successCallback: (instance: WebAssembly.Instance) => void,
  ) => WebAssembly.Exports;
}

type PngWasmInitInput = URL | BufferSource | WebAssembly.Module | string;

export interface WasmInitializer {
  initEmscriptenCodec?: (
    codec: EmscriptenCodecKind,
  ) => Promise<EmscriptenCodecInitOptions | undefined>;
  initPngCodec?: () => Promise<PngWasmInitInput | undefined>;
}

export interface ProcessorWorkerApi {
  processImage: (request: ProcessImageRequest) => Promise<ProcessImageResult>;
  processNovelDocument: (request: ProcessNovelRequest) => Promise<ProcessNovelResult>;
}
