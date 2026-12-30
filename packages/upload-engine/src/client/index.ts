/**
 * 客户端纯上传引擎出口（@moelian/upload-engine/client），零导入器与 ZIP/XML 解析依赖。
 * 对外仅导出 createUploadEngine 工厂函数及上传计划、传输层、快照和 Worker 契约类型。
 */

export { createUploadEngine } from './engine.ts';
export type {
  ChapterUploadFileSlot,
  CommitChapterUploadInput,
  CommitChapterUploadOutput,
  CreateAssetResourceInput,
  CreateAssetResourceOutput,
  InitChapterUploadInput,
  InitChapterUploadOutput,
  PresignChapterUploadInput,
  PresignChapterUploadOutput,
  PresignedChapterUploadSlot,
  PutObjectInput,
  PutProgressEvent,
  UploadTransport,
  VerifyAssetResourceOutput,
} from './transport.ts';
export type {
  AssetUploadProgressDetail,
  ChapterContentSession,
  ChapterUploadPlan,
  ChapterUploadPlanItem,
  JobCompletedEvent,
  LazyChapterContentReader,
  LazyFileReader,
  PixelCropArea,
  PrepareAssetOptions,
  PrepareAssetResult,
  PresignedUploadObject,
  ProcessedMangaImage,
  ProcessMangaImagesOptions,
  ProcessMangaImagesProgress,
  RightAngleRotation,
  UnitCompletedEvent,
  UploadAssetOptions,
  UploadAssetResult,
  UploadCapsuleMode,
  UploadCapsulePhase,
  UploadCapsuleSnapshot,
  UploadEngine,
  UploadEngineDeps,
  UploadEngineSnapshot,
  UploadJobCapabilities,
  UploadJobControlAction,
  UploadJobSnapshot,
  UploadJobStatus,
  UploadPresignedObjectsOptions,
  UploadUnitCapabilities,
  UploadUnitSnapshot,
  UploadUnitStatus,
} from './types.ts';
export type { ProcessorWorkerApi } from './worker-types.ts';
