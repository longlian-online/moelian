/**
 * Web Worker 运行时入口，通过 Comlink 向主线程暴露图片与小说预处理接口。
 * 统一收集产出字节的底层 ArrayBuffer 并使用零拷贝 Transferable 回传，降低大文件内存峰值。
 */

import { expose, transfer } from 'comlink';

import type { ProcessorWorkerApi } from '../worker-types.ts';
import { createProcessorApi } from './processor.ts';

const coreApi = createProcessorApi();

/** 去重收集输出 Uint8Array 关联的 ArrayBuffer，作为 Comlink transfer 零拷贝清单。 */
const collectUniqueBuffers = (views: Array<Uint8Array>): Array<ArrayBuffer> => {
  const unique = new Set<ArrayBuffer>();
  for (const view of views) {
    if (view.buffer instanceof ArrayBuffer) {
      unique.add(view.buffer);
    }
  }
  return [...unique];
};

const workerApi: ProcessorWorkerApi = {
  processImage: async (request) => {
    const result = await coreApi.processImage(request);
    const buffers = collectUniqueBuffers(result.slices.map((slice) => slice.bytes));
    return transfer(result, buffers);
  },
  processNovelDocument: async (request) => {
    const result = await coreApi.processNovelDocument(request);
    const buffers = collectUniqueBuffers([
      result.indexJsonBytes,
      ...result.images.map((image) => image.bytes),
    ]);
    return transfer(result, buffers);
  },
};

expose(workerApi);
