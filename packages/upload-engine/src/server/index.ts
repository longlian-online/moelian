/**
 * 服务端上传存储编排入口（@moelian/upload-engine/server），仅限 apps/api 后端引用。
 * 统一导出厂商无关对象存储端口（ObjectStoragePort）与服务端核验/转正/清理编排器。
 */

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
} from './orchestrator.ts';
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
} from './orchestrator.ts';

export type { PromoteFileMapping } from '../core/index.ts';
