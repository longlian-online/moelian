/**
 * 主线程 Worker 池与后台处理 Worker 之间的 RPC 请求/响应协议与 WASM 初始化类型定义。
 * 同时约束真实 Comlink Worker 代理与测试环境注入的同步/内存 processorOverride。
 */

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

/** Worker 对外暴露的媒体处理 RPC 契约（图片转码切片与小说文档解析）。 */
export interface ProcessorWorkerApi {
  /** 执行单张图片的魔数校验、裁剪旋转、缩放转 WebP 及可选超长条漫切片。 */
  processImage: (request: ProcessImageRequest) => Promise<ProcessImageResult>;
  /** 解析 .txt 或 .docx 小说源文档并产出经校验的 index.json 字节及去重插图列表。 */
  processNovelDocument: (request: ProcessNovelRequest) => Promise<ProcessNovelResult>;
}
