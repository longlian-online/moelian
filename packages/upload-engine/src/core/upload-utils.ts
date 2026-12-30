/**
 * 上传通用纯工具与文案常量模块（脱敏、取消判定、进度百分比、速率与容量格式化）。
 * 放在纯同构核心层，便于后台组件按需引用而不拉入客户端引擎本体。
 */

export const DEFAULT_UPLOAD_TIMEOUT_MS = 120_000;
export const MAX_IN_FLIGHT_PERCENT = 99;
export const DEFAULT_UPLOAD_ERROR_MESSAGE = '上传操作失败，请稍后重试';
export const UPLOAD_CANCELLED_MESSAGE = '上传已取消';

const BYTES_PER_KIB = 1024;
const BYTES_PER_MIB = BYTES_PER_KIB * BYTES_PER_KIB;
const BYTES_PER_GIB = BYTES_PER_MIB * BYTES_PER_KIB;
const SPEED_UNITS = ['B/s', 'KB/s', 'MB/s', 'GB/s'] as const;

const SENSITIVE_URL_PATTERN = /(?:https?:)?\/\/\S+/gi;
const SENSITIVE_QUERY_SECRET_PATTERN =
  /([?&]?(?:q-signature|q-ak|q-sign-time|q-key-time|q-header-list|q-url-param-list|x-cos-security-token|x-amz-signature|x-amz-credential|x-amz-security-token|token|signature)=)[^&\s]+/gi;

/** 对错误消息中的预签名 URL 与签名/令牌查询参数脱敏，避免泄露凭证。 */
export const sanitizeErrorMessage = (rawMessage: string): string =>
  rawMessage
    .replace(SENSITIVE_URL_PATTERN, '[已脱敏链接]')
    .replace(SENSITIVE_QUERY_SECRET_PATTERN, '$1[已脱敏]')
    .trim();

/** 判断异常或关联信号是否表示上传已被用户或流程主动取消（AbortError）。 */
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

/** 将传输中字节比换算为 [0, 99] 进度百分比，100% 仅在最终确认落库后设置。 */
export const computeInFlightPercent = (loaded: number, total: number): number => {
  if (!Number.isFinite(loaded) || !Number.isFinite(total) || total <= 0 || loaded <= 0) {
    return 0;
  }
  return Math.min(MAX_IN_FLIGHT_PERCENT, Math.floor((loaded / total) * 100));
};

/** 将每秒字节数格式化为自适应单位的可读传输速率字符串（如 1.50 MB/s）。 */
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

/** 将字节上限格式化为整除的 GB / MB / KB / B 人类可读标签。 */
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
