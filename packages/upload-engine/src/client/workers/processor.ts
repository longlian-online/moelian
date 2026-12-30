/**
 * Worker 核心处理接口组装器，同时被真实 Web Worker 与 Node/Vitest 单测直接复用。
 * 默认仅加载图片处理管线，小说解析器（novel-processor.ts）延迟至处理小说请求时再动态引入。
 */

import type { ProcessorWorkerApi, WasmInitializer } from '../worker-types.ts';
import { createImageProcessor } from './image-processor.ts';

export interface CreateProcessorApiOptions {
  initWasm?: WasmInitializer;
}

/** 创建图片与小说处理组合 API；支持注入自定义 WASM 初始化器（供测试环境复用）。 */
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
