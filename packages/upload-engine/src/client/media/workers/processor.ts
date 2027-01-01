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
      // 小说解析器（含 zip.js + fast-xml-parser）延迟至处理小说请求时按需加载。
      const { processNovelDocument } = await import('./novel-processor.ts');
      return processNovelDocument(request, imageProcessor);
    },
  };
};
