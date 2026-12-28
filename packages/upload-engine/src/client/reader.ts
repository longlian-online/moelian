import { prepareSingleAsset } from './asset-uploader.ts';
import { createUploadEngine } from './engine.ts';
import type { SubmissionTransport, UploadEngine, UploadEngineDeps } from './types.ts';
import { createWorkerPool } from './worker-pool.ts';

export type { InspectionResult, UploadJobSnapshot, ConflictFormatChoice } from './types.ts';
export const createReaderUploadEngine = (
  deps: Omit<UploadEngineDeps, 'transport' | 'onUnitCompleted'> & {
    transport: SubmissionTransport;
  },
): Pick<
  UploadEngine,
  'inspect' | 'commit' | 'control' | 'getSnapshot' | 'subscribe' | 'dispose' | 'resetSession'
> => createUploadEngine(deps);
export {
  toInspectionContext,
  defaultUploadIds,
  uploadSelection,
  takeUploadFiles,
} from './types.ts';

// 只在本地处理封面，不创建管理端上传凭证。
export const prepareReaderCover: UploadEngine['prepareAsset'] = async (file, options) => {
  const pool = createWorkerPool({ concurrency: 1 });
  try {
    return await prepareSingleAsset(
      { ensureWorkerPool: () => pool, now: Date.now },
      file,
      options,
      new AbortController().signal,
    );
  } finally {
    pool.dispose();
  }
};
