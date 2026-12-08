import type { ProcessorWorkerApi, WasmInitializer } from '../worker-types.ts';
import { createImageProcessor } from './image-processor.ts';
import { processNovelDocument } from './novel-processor.ts';

export interface CreateProcessorApiOptions {
  readonly initWasm?: WasmInitializer;
}

export const createProcessorApi = (options?: CreateProcessorApiOptions): ProcessorWorkerApi => {
  const imageProcessor = createImageProcessor(options?.initWasm);
  return {
    processImage: imageProcessor.processImage,
    processNovelDocument,
  };
};
