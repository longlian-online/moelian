export { DEFAULT_PRESIGNED_EXPIRES_SECONDS } from './storage-port.ts';
export type {
  ObjectStoragePort,
  StorageDirectoryObject,
  StorageObjectHead,
  StoragePutBody,
} from './storage-port.ts';

export {
  createUploadStorageOrchestrator,
  UPLOAD_ORCHESTRATOR_ERROR_CODES,
  UploadOrchestratorError,
} from './orchestrator/index.ts';
export type {
  ExpectedStorageFile,
  PromoteChapterInput,
  PromoteChapterResult,
  PromoteProgressEvent,
  UploadOrchestratorErrorCode,
  UploadOrchestratorErrorOptions,
  UploadStorageOrchestrator,
  UploadStorageOrchestratorOptions,
  VerifyChapterFailure,
  VerifyChapterFailureReason,
  VerifyChapterObjectsInput,
  VerifyChapterObjectsResult,
  VerifyChapterSuccess,
  VerifySingleAssetFailureReason,
  VerifySingleAssetResult,
  WriteNovelIndexFailureReason,
  WriteNovelIndexResult,
} from './orchestrator/index.ts';

export type { PromoteFileMapping } from '../core/manifest.ts';
