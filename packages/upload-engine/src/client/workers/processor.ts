import type { ProcessorWorkerApi, WasmInitializer } from '../worker-types.ts';
import { createImageProcessor } from './image-processor.ts';

export interface CreateProcessorApiOptions {
  initWasm?: WasmInitializer;
}

export const createProcessorApi = (options?: CreateProcessorApiOptions): ProcessorWorkerApi => {
  const imageProcessor = createImageProcessor(options?.initWasm);
  return {
    processImage: imageProcessor.processImage,
    processNovelDocument: async (request) => {
      const { processNovelDocument } = await import('./novel-processor.ts');
      return processNovelDocument(request, imageProcessor);
    },
  };
};
