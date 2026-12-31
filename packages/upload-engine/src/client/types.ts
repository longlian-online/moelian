import type {
  AdminResourceUploadType,
  AdminSingleAssetProfileKey,
  ContentType,
  MangaAllowedExt,
  SingleAssetAllowedExt,
} from '@moelian/contracts/common';

import type { PixelCropArea, RightAngleRotation } from '../core/image-compression.ts';
import type { ProcessorWorkerApi } from './media/worker-types.ts';
import type { UploadTransport } from './transport/transport.ts';

export type { PixelCropArea, RightAngleRotation } from '../core/image-compression.ts';

/** 惰性单文件读取句柄，仅在章节进入预处理阶段时才按需读取字节流。 */
export interface LazyFileReader {
  name: string;
  relativePath: string;
  size: number;
  readBytes: (signal?: AbortSignal) => Promise<Uint8Array>;
}

/** 已打开的章节源读取会话（如打开的 ZIP 句柄），消费完成后必须调用 `close` 释放资源。 */
export interface ChapterContentSession {
  entries: Array<LazyFileReader>;
  close: () => Promise<void>;
}

/** 章节内容的惰性打开器，隔离本地 `File`、目录项、ZIP 条目与内存分章文本的读取差异。 */
export interface LazyChapterContentReader {
  open: (signal?: AbortSignal) => Promise<ChapterContentSession>;
}

export interface ChapterUploadPlanItem {
  title: string;
  contentType: ContentType;
  sortHint: number;
  totalBytes: number;
  sourceReader: LazyChapterContentReader;
}

/** 交给 {@link UploadEngine.enqueueChapters} 执行的标准化章节上传计划（通常由导入器产出）。 */
export interface ChapterUploadPlan {
  workId: number;
  /** 仅单章替换模式传入；此时 `chapters` 仅允许包含 1 项。 */
  replaceChapterId?: number;
  sourceBundleName?: string;
  autoPublish?: boolean;
  publishWork?: boolean;
  chapters: Array<ChapterUploadPlanItem>;
}

/** 对单个上传任务执行的控制动作，同任务内的动作按提交顺序串行生效。 */
export type UploadJobControlAction = 'pause' | 'resume' | 'retry' | 'cancel' | 'dismiss';

export type UploadJobStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'partial-failed'
  | 'failed'
  | 'cancelled';

export type UploadUnitStatus =
  | 'queued'
  | 'preparing'
  | 'uploading'
  | 'committing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface UploadUnitCapabilities {
  readonly canRetry: boolean;
  readonly canCancel: boolean;
}

export interface UploadUnitCoreFields {
  readonly unitClientId: string;
  readonly resourceId: number | null;
  readonly originalProductId: number | null;
  readonly title: string;
  readonly contentType: ContentType;
  readonly sortHint: number;
  readonly status: UploadUnitStatus;
  readonly chapterId: number | null;
  readonly pageCount: number | null;
  readonly wordCount: number | null;
  readonly published: boolean;
  readonly error: string | null;
}

export interface UploadUnitSnapshot extends UploadUnitCoreFields {
  readonly progressPercent: number;
  readonly totalBytes: number;
  readonly uploadedBytes: number;
  readonly totalFiles: number;
  readonly uploadedFiles: number;
  readonly capabilities: UploadUnitCapabilities;
}

export interface UploadJobCapabilities {
  readonly canPause: boolean;
  readonly canResume: boolean;
  readonly canRetry: boolean;
  readonly canCancel: boolean;
  readonly canDismiss: boolean;
}

interface UploadJobCoreFields {
  readonly jobId: string;
  readonly sourceBundleName: string | null;
  readonly workId: number;
  readonly replaceChapterId: number | null;
  readonly autoPublish: boolean;
  readonly publishWork: boolean;
  readonly createdAt: number;
  readonly status: UploadJobStatus;
  readonly error: string | null;
}

export interface UploadJobSnapshot extends UploadJobCoreFields {
  readonly progressPercent: number;
  readonly totalBytes: number;
  readonly uploadedBytes: number;
  readonly completedUnits: number;
  readonly failedUnits: number;
  readonly totalUnits: number;
  readonly units: ReadonlyArray<UploadUnitSnapshot>;
  readonly capabilities: UploadJobCapabilities;
}

/** 不可变领域快照，引用仅在状态变更时替换，可直接配合 React `useSyncExternalStore` 消费。 */
export interface UploadEngineSnapshot {
  readonly jobs: ReadonlyArray<UploadJobSnapshot>;
  readonly activeJobs: ReadonlyArray<UploadJobSnapshot>;
  readonly completedJobs: ReadonlyArray<UploadJobSnapshot>;
  readonly failedJobs: ReadonlyArray<UploadJobSnapshot>;
  readonly hasActiveUploads: boolean;
}

export interface AssetUploadProgressDetail {
  percent: number;
  loaded: number;
  total: number;
  bytesPerSecond: number;
}

/** {@link UploadEngine.prepareAsset} 的本地单图预处理参数。 */
export interface PrepareAssetOptions {
  profile: AdminSingleAssetProfileKey;
  /** 旋转后的像素裁剪框；省略时仅按 `profile` 执行缩放与 WebP 编码。 */
  crop?: PixelCropArea;
  /** 裁剪前应用的顺时针直角旋转角度。 */
  rotation?: RightAngleRotation;
  /** 自定义产出 `File.name`；省略时按原文件名与输出扩展名自动推导。 */
  outputFileName?: string;
  signal?: AbortSignal;
}

export interface PrepareAssetResult {
  file: File;
  width: number;
  height: number;
  ext: SingleAssetAllowedExt;
  mimeType: string;
  size: number;
}

/** {@link UploadEngine.uploadAsset} 的单图压缩直传参数。 */
export interface UploadAssetOptions {
  kind: AdminResourceUploadType;
  profile: AdminSingleAssetProfileKey;
  /** 传输中 `pct` 封顶 `99`，服务端 `verify` 通过后补发 `100`。 */
  onProgress?: (pct: number, detail: AssetUploadProgressDetail) => void;
  signal?: AbortSignal;
}

export interface UploadAssetResult {
  resourceId: number;
  url: string;
}

export interface ProcessedMangaImage {
  originalName: string;
  blob: Blob;
  ext: MangaAllowedExt;
  mimeType: string;
  size: number;
  width: number;
  height: number;
}

export interface ProcessMangaImagesProgress {
  completedFiles: number;
  totalFiles: number;
}

export interface ProcessMangaImagesOptions {
  onProgress?: (progress: ProcessMangaImagesProgress) => void;
  signal?: AbortSignal;
}

export interface PresignedUploadObject {
  url: string;
  blob: Blob;
  contentType: string;
}

/** {@link UploadEngine.uploadPresignedObjects} 的批量预签名直传参数。 */
export interface UploadPresignedObjectsOptions {
  /**
   * 批量直传最大并发数。
   *
   * @default 3
   */
  concurrency?: number;

  /** 传输中整体百分比封顶 `99`，全部对象上传完成后回调 `100`。 */
  onProgress?: (percent: number) => void;

  signal?: AbortSignal;
}

export interface UnitCompletedEvent {
  jobId: string;
  unitClientId: string;
  resourceId: number;
  workId: number;
  chapterId: number;
  title: string;
  contentType: ContentType;
  pageCount: number | null;
  wordCount: number | null;
  published: boolean;
  workPublished: boolean;
}

export interface JobCompletedEvent {
  jobId: string;
  status: Extract<UploadJobStatus, 'completed' | 'partial-failed' | 'failed' | 'cancelled'>;
  workId: number;
  replaceChapterId: number | null;
  autoPublish: boolean;
  completedUnits: number;
  failedUnits: number;
  totalUnits: number;
  publishedCount: number;
  fatalAuthError: boolean;
  error: string | null;
}

/** {@link createUploadEngine} 的依赖注入与运行时调优参数。 */
export interface UploadEngineDeps {
  /** 业务 API 与对象存储传输端口（生产环境接 oRPC 适配器，单测接内存替身）。 */
  transport: UploadTransport;

  /**
   * 判断异常是否属于登录过期等致命鉴权错误。
   *
   * 命中时立即停止网络重试、终止当前任务并在 `JobCompletedEvent` 中标记 `fatalAuthError: true`。
   */
  isFatalAuthError?: (error: unknown) => boolean;

  /** 自定义面向 UI 快照的脱敏错误文案；省略时使用引擎内置脱敏格式化器（自动遮蔽签名 URL）。 */
  formatErrorMessage?: (error: unknown) => string;

  /** 单话提交入库成功后的回调，适合按 `workId` / `chapterId` 精准刷新查询缓存。 */
  onUnitCompleted?: (event: UnitCompletedEvent) => void;

  /** 整批任务进入终态（`completed` / `partial-failed` / `failed` / `cancelled`）后的汇总回调。 */
  onJobCompleted?: (event: JobCompletedEvent) => void;

  /**
   * Worker 池最大并发线程数；默认按 `navigator.hardwareConcurrency` 夹紧在 `2–4`。
   *
   * @default 2–4
   */
  workerConcurrency?: number;

  /**
   * 瞬态网络/5xx 错误指数退避重试的最小等待时间（单位：ms）。
   *
   * @default 500
   */
  retryMinTimeoutMs?: number;

  /**
   * 章节直传触发章级 single-flight 预签名续签的时间阈值（单位：ms）。
   *
   * @default 60_000
   */
  signatureRefreshIntervalMs?: number;

  /**
   * 进程内单调时钟（单位：ms），仅用于续签窗口判断与瞬时速率采样，不用于持久化或实体时间戳。
   *
   * @default performance.now
   */
  now?: () => number;

  /** 跳过真实 Web Worker 派生的同步/内存处理器替身，仅供单测环境注入。 */
  processorOverride?: ProcessorWorkerApi;

  /** 自定义 Worker 实例工厂，用于覆盖默认的 Vite `new Worker(new URL(...))` 入口。 */
  createWorker?: () => Worker;
}

/**
 * 浏览器端上传引擎公共门面，提供章节队列、单图资产、漫画理图与响应式状态订阅能力。
 *
 * 所有对外抛出的错误消息均已自动经过 URL 与临时签名查询参数脱敏，可直接安全展示在管理端界面。
 */
export interface UploadEngine {
  /**
   * 将标准化章节上传计划压入队列并在后台异步执行，立即返回新建任务 `jobId`。
   *
   * 执行契约：
   * - 任务内各话严格串行调度（按 `sortHint`），单话内图片/插图经 Worker 预处理后 3 路并发直传对象存储；
   * - 每页 `PUT` 成功后立即从内存释放对应 `Blob`，暂停或重试时自动跳过已传页；
   * - 超过 `signatureRefreshIntervalMs`（默认 60s）自动合并续签，若服务端 `Pending` 满 30 分钟已被回收（`UPLOAD_STATE_CONFLICT`）则清空会话自动重建重跑一次。
   *
   * @param plan 通常由 `@moelian/upload-engine/client/importer` 产出的惰性章节上传计划
   * @returns 新建任务的唯一 `jobId`（UUIDv7），可用于后续 {@link control} 操作
   * @throws {Error} 当计划不含任何章节或单章替换模式传入多章时抛出
   */
  enqueueChapters: (plan: ChapterUploadPlan) => Promise<string>;

  /**
   * 对指定任务执行状态控制动作（`pause` / `resume` / `retry` / `cancel` / `dismiss`）。
   *
   * 同一 `jobId` 下的所有控制调用通过串行链排队执行：暂停与取消会等待当前在途网络波次干净退出后
   * 再统一落入终态，杜绝连点按钮引发的状态覆盖与幽灵续传。
   */
  control: (jobId: string, action: UploadJobControlAction) => Promise<void>;

  /**
   * 在 Worker 内执行单图本地预处理（裁切、直角旋转、等比缩放并强制编码为 WebP），不发起任何网络请求。
   *
   * 始终输出 WebP（不回退原始格式），用于封面裁剪弹窗等「先本地暂存、随表单一并提交」场景，
   * 确保后续调用 {@link uploadAsset} 时可命中合规静态 WebP 零重编直通路径。
   *
   * @returns 可直接暂存在表单状态中的已编码 `File` 及最终宽高/字节数
   */
  prepareAsset: (file: File, options: PrepareAssetOptions) => Promise<PrepareAssetResult>;

  /**
   * 完成单图资产预处理、预签名直传与服务端核验的完整三段流程（`create → PUT → verify`）。
   *
   * 输入大小放宽至 `MAX_FILE_BYTES`，输出严控在 `MAX_SINGLE_ASSET_BYTES` 内；已满足对应 `profile`
   * 尺寸与大小上限的静态 WebP 会直接零重编透传，动图 WebP 会被显式拒绝。
   *
   * @returns 服务端核验通过后的 `resourceId` 与可用预览地址 `url`
   */
  uploadAsset: (file: File, options: UploadAssetOptions) => Promise<UploadAssetResult>;

  /**
   * 按自然序在 Worker 池内批量转码漫画新增页（支持超长条漫自动缩放切片），为在线理图准备待传 `Blob`。
   *
   * 显式拒绝动图 WebP；任一文件校验/转码失败或外部 `signal` 触发取消时采用 fail-fast 立即短路剩余任务。
   */
  processMangaImages: (
    files: Array<File>,
    options?: ProcessMangaImagesOptions,
  ) => Promise<Array<ProcessedMangaImage>>;

  /**
   * 将一组已由业务后端签好预签名 URL 的对象并发直传至对象存储（内置瞬态网络错误重试与汇总进度）。
   *
   * 任一对象失败或外部 `signal` 中止时采用 fail-fast 立即短路剩余待传项，并在全部成功后补发 `100` 进度。
   */
  uploadPresignedObjects: (
    items: Array<PresignedUploadObject>,
    options?: UploadPresignedObjectsOptions,
  ) => Promise<void>;

  /**
   * 订阅引擎领域快照变更，接口契约与 React `useSyncExternalStore` 完全对齐。
   *
   * @returns 取消订阅的清理函数
   */
  subscribe: (listener: () => void) => () => void;

  /**
   * 同步读取当前不可变领域快照（无变更时保持引用恒等）。
   *
   * 仅承载领域状态，不耦合 UI 展示投影（管理端顶栏胶囊视图由消费端自行派生）。
   */
  getSnapshot: () => UploadEngineSnapshot;

  /**
   * 中止全部在途章节/单图/理图操作并清空任务队列，同时保留已派生的 Worker 池以供后续会话复用。
   *
   * 适用于切换登录态或重置后台会话；若需彻底释放 Worker 线程资源，请改用 {@link dispose}。
   */
  resetSession: () => Promise<void>;

  /**
   * 中止全部在途操作、清空任务队列并永久销毁底层 Worker 池，释放全部线程与内存资源。
   *
   * 仅应在应用卸载或不再使用该引擎实例时调用。
   */
  dispose: () => Promise<void>;
}
