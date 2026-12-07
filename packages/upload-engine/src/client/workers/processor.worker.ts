import { expose, transfer } from 'comlink';

import type { ProcessorWorkerApi } from '../worker-types.ts';
import { createProcessorApi } from './processor.ts';

const coreApi = createProcessorApi();

const collectUniqueBuffers = (views: ReadonlyArray<Uint8Array>): Array<ArrayBuffer> => {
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
