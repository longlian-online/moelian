export const DEFAULT_UPLOAD_TIMEOUT_MS = 120_000;
export const MAX_IN_FLIGHT_PERCENT = 99;
/** 完成态百分比上限（`100`）；传输中进度由 {@link computeInFlightPercent} 封顶于 `99`。 */
export const MAX_PERCENT = 100;
/** 无法提取可读错误原因时的默认兜底提示文案。 */
export const DEFAULT_UPLOAD_ERROR_MESSAGE = '上传操作失败，请稍后重试';
/** 任务或单图上传被主动中止时的标准提示文案。 */
export const UPLOAD_CANCELLED_MESSAGE = '上传已取消';

const BYTES_PER_KIB = 1024;
const BYTES_PER_MIB = BYTES_PER_KIB * BYTES_PER_KIB;
const BYTES_PER_GIB = BYTES_PER_MIB * BYTES_PER_KIB;
const SPEED_UNITS = ['B/s', 'KB/s', 'MB/s', 'GB/s'] as const;

const SENSITIVE_URL_PATTERN = /(?:https?:)?\/\/\S+/gi;
const SENSITIVE_QUERY_SECRET_PATTERN =
  /([?&]?(?:q-signature|q-ak|q-sign-time|q-key-time|q-header-list|q-url-param-list|x-cos-security-token|x-amz-signature|x-amz-credential|x-amz-security-token|token|signature)=)[^&\s]+/gi;

/** 脱敏错误文案中的完整 URL 与签名查询参数（COS / S3 临时凭证），防止预签名密钥泄露到 UI 或日志。 */
export const sanitizeErrorMessage = (rawMessage: string): string =>
  rawMessage
    .replace(SENSITIVE_URL_PATTERN, '[已脱敏链接]')
    .replace(SENSITIVE_QUERY_SECRET_PATTERN, '$1[已脱敏]')
    .trim();

// 经函数读取 aborted 规避 TS 控制流跨 await 将并发变更信号收窄为常量 false。
export const isSignalAborted = (signal: { readonly aborted: boolean }): boolean => signal.aborted;

class NormalizedRetryError extends Error {
  readonly code?: string;
  readonly status?: number;

  constructor(message: string, options: { cause: unknown; code?: string; status?: number }) {
    super(message, { cause: options.cause });
    this.name = 'NormalizedRetryError';
    if (options.code !== undefined) {
      this.code = options.code;
    }
    if (options.status !== undefined) {
      this.status = options.status;
    }
  }
}

export const extractErrorCode = (error: unknown): string | undefined => {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  if ('code' in error && typeof error.code === 'string' && error.code.length > 0) {
    return error.code;
  }
  if (
    'data' in error &&
    typeof error.data === 'object' &&
    error.data !== null &&
    'code' in error.data &&
    typeof error.data.code === 'string' &&
    error.data.code.length > 0
  ) {
    return error.data.code;
  }
  return undefined;
};

export const extractErrorStatus = (error: unknown): number | undefined => {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  if ('status' in error && typeof error.status === 'number' && Number.isFinite(error.status)) {
    return error.status;
  }
  if (
    'statusCode' in error &&
    typeof error.statusCode === 'number' &&
    Number.isFinite(error.statusCode)
  ) {
    return error.statusCode;
  }
  return undefined;
};

// 规避 p-retry@9 将非 Error 拒绝值直接改写为不可重试的 TypeError。
export const normalizeThrownError = (
  error: unknown,
  fallbackMessage = DEFAULT_UPLOAD_ERROR_MESSAGE,
): Error => {
  if (error instanceof Error) {
    return error;
  }
  if (typeof error === 'object' && error !== null) {
    const rawMessage =
      'message' in error && typeof error.message === 'string' && error.message.trim().length > 0
        ? error.message.trim()
        : fallbackMessage;
    return new NormalizedRetryError(rawMessage, {
      cause: error,
      code: extractErrorCode(error),
      status: extractErrorStatus(error),
    });
  }
  return new Error(
    typeof error === 'string' && error.trim().length > 0 ? error.trim() : fallbackMessage,
    { cause: error },
  );
};

/** 统一判断异常或关联信号是否属于主动取消（兼容 `AbortError`、信号已中止与底层取消错误）。 */
export const isUploadAbortError = (
  error: unknown,
  signal?: { readonly aborted: boolean },
): boolean => {
  if (signal?.aborted) {
    return true;
  }
  if (error instanceof Error) {
    return error.name === 'AbortError';
  }
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
  );
};

/** 计算传输中整数进度百分比，封顶 `99`；`100` 仅在服务端核验或落库确认后由调用方写入。 */
export const computeInFlightPercent = (loaded: number, total: number): number => {
  if (!Number.isFinite(loaded) || !Number.isFinite(total) || total <= 0 || loaded <= 0) {
    return 0;
  }
  return Math.min(MAX_IN_FLIGHT_PERCENT, Math.floor((loaded / total) * 100));
};

/** 将字节速率格式化为人类可读速率字符串（`B/s` / `KB/s` / `MB/s` / `GB/s`）；非正值返回空串。 */
export const formatTransferSpeed = (bytesPerSecond: number): string => {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
    return '0 B/s';
  }
  let unitIndex = 0;
  let speed = bytesPerSecond;
  while (speed >= BYTES_PER_KIB && unitIndex < SPEED_UNITS.length - 1) {
    speed /= BYTES_PER_KIB;
    unitIndex += 1;
  }
  return `${speed.toFixed(2)} ${SPEED_UNITS[unitIndex] ?? 'B/s'}`;
};

export const formatByteLimit = (bytes: number): string => {
  if (bytes >= BYTES_PER_GIB && bytes % BYTES_PER_GIB === 0) {
    return `${bytes / BYTES_PER_GIB}GB`;
  }
  if (bytes >= BYTES_PER_MIB && bytes % BYTES_PER_MIB === 0) {
    return `${bytes / BYTES_PER_MIB}MB`;
  }
  if (bytes >= BYTES_PER_KIB && bytes % BYTES_PER_KIB === 0) {
    return `${bytes / BYTES_PER_KIB}KB`;
  }
  return `${bytes}B`;
};
