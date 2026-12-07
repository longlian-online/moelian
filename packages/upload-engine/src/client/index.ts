import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js';
import { releaseProxy, wrap } from 'comlink';

import { UPLOAD_ENGINE_PACKAGE_NAME } from '../core/index.ts';
import type { UploadEngineEntryInfo } from '../core/index.ts';
import type { ProcessorWorkerProbeApi, WasmWorkerProbeResult } from './worker-probe-types.ts';

export type { ProcessorWorkerProbeApi, WasmWorkerProbeResult } from './worker-probe-types.ts';

const DEFAULT_PROBE_ENTRY_NAME = 'gate1/你好.txt';
const DEFAULT_PROBE_CONTENT = 'moelian-wasm-ok';

// TODO(upload-engine, Slice 3): 门禁 1 临时探针接口与工厂，Slice 3 升级为正式 createUploadEngine 后移除
export interface WasmWorkerProbeHandle {
  readonly run: (entryName?: string, content?: string) => Promise<WasmWorkerProbeResult>;
  readonly dispose: () => void;
}

export const getUploadEngineClientInfo = (): UploadEngineEntryInfo => ({
  packageName: UPLOAD_ENGINE_PACKAGE_NAME,
  entry: 'client',
});

export const createProbeZipBlob = async (
  entryName = DEFAULT_PROBE_ENTRY_NAME,
  content = DEFAULT_PROBE_CONTENT,
): Promise<Blob> => {
  const writer = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false });
  await writer.add(entryName, new TextReader(content));
  return writer.close();
};

export const createWasmWorkerProbe = (): WasmWorkerProbeHandle => {
  const worker = new Worker(new URL('./workers/processor.worker.ts', import.meta.url), {
    type: 'module',
  });
  const proxy = wrap<ProcessorWorkerProbeApi>(worker);
  let disposed = false;
  const assertActive = (): void => {
    if (disposed) {
      throw new Error('WASM worker probe has already been disposed.');
    }
  };

  return {
    run: async (entryName, content) => {
      assertActive();
      const zipBlob = await createProbeZipBlob(entryName, content);
      assertActive();
      return proxy.probeZipAndWebp(zipBlob);
    },
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      proxy[releaseProxy]();
      worker.terminate();
    },
  };
};
