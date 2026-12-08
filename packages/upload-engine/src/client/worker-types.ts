import type {
  MangaAllowedExt,
  NovelImageAllowedExt,
  NovelIndexBlock,
  NovelSourceExt,
  SingleAssetAllowedExt,
} from '@moelian/contracts/common';

type ImageTargetScope = 'manga' | 'single-asset';

export interface ProcessImageRequest {
  readonly bytes: Uint8Array;
  readonly fileName: string;
  readonly scope: ImageTargetScope;
  readonly encodeWebp: boolean;
  readonly allowSlicing: boolean;
  readonly maxOutputBytes: number;
}

export interface ProcessImageSlice {
  readonly bytes: Uint8Array;
  readonly ext: MangaAllowedExt | SingleAssetAllowedExt;
  readonly mimeType: string;
  readonly width: number;
  readonly height: number;
  readonly usedOriginal: boolean;
}

export interface ProcessImageResult {
  readonly slices: ReadonlyArray<ProcessImageSlice>;
  readonly originalWidth: number;
  readonly originalHeight: number;
}

export interface ProcessNovelRequest {
  readonly format: NovelSourceExt;
  readonly bytes: Uint8Array;
  readonly fileName: string;
}

export interface ProcessNovelImage {
  readonly stem: string;
  readonly storageName: string;
  readonly ext: NovelImageAllowedExt;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
  readonly originalName: string;
}

export interface ProcessNovelResult {
  readonly blocks: ReadonlyArray<NovelIndexBlock>;
  readonly indexJsonBytes: Uint8Array;
  readonly wordCount: number;
  readonly images: ReadonlyArray<ProcessNovelImage>;
  readonly detectedEncoding?: string;
}

export type EmscriptenCodecKind = 'webp-encode' | 'webp-decode' | 'jpeg-decode';

export interface EmscriptenCodecInitOptions {
  readonly locateFile?: (path: string, prefix?: string) => string;
  readonly instantiateWasm?: (
    imports: WebAssembly.Imports,
    successCallback: (instance: WebAssembly.Instance) => void,
  ) => WebAssembly.Exports;
}

type PngWasmInitInput = URL | BufferSource | WebAssembly.Module | string;

export interface WasmInitializer {
  readonly initEmscriptenCodec?: (
    codec: EmscriptenCodecKind,
  ) => Promise<EmscriptenCodecInitOptions | undefined>;
  readonly initPngCodec?: () => Promise<PngWasmInitInput | undefined>;
}

export interface ProcessorWorkerApi {
  readonly processImage: (request: ProcessImageRequest) => Promise<ProcessImageResult>;
  readonly processNovelDocument: (request: ProcessNovelRequest) => Promise<ProcessNovelResult>;
}
