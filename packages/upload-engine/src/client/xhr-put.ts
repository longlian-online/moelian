import { DEFAULT_OCTET_STREAM_CONTENT_TYPE } from '../core/mime.ts';
import type { PutObjectInput } from './transport.ts';

export const DEFAULT_UPLOAD_TIMEOUT_MS = 120_000;
export const MAX_IN_FLIGHT_PERCENT = 99;

const HTTP_SUCCESS_MIN = 200;
const HTTP_SUCCESS_MAX_EXCLUSIVE = 300;
const BYTES_PER_KIB = 1024;
const BYTES_PER_MIB = BYTES_PER_KIB * BYTES_PER_KIB;
const BYTES_PER_GIB = BYTES_PER_MIB * BYTES_PER_KIB;
const SPEED_UNITS = ['B/s', 'KB/s', 'MB/s', 'GB/s'] as const;

export type XhrUploadErrorKind = 'http' | 'network' | 'timeout';

export interface XhrUploadErrorOptions extends ErrorOptions {
  readonly kind: XhrUploadErrorKind;
  readonly status?: number;
}

export class XhrUploadError extends Error {
  readonly kind: XhrUploadErrorKind;
  readonly status?: number;

  constructor(message: string, options: XhrUploadErrorOptions) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'XhrUploadError';
    this.kind = options.kind;
    if (options.status !== undefined) {
      this.status = options.status;
    }
  }
}

export const createAbortError = (signalOrMessage?: AbortSignal | string): unknown => {
  if (typeof signalOrMessage === 'string') {
    return new DOMException(signalOrMessage, 'AbortError');
  }
  return signalOrMessage?.reason ?? new DOMException('上传已取消', 'AbortError');
};

export const isUploadAbortError = (error: unknown, signal?: AbortSignal): boolean => {
  if (signal?.aborted) {
    return true;
  }
  if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
    return error.name === 'AbortError';
  }
  if (error instanceof Error) {
    return error.name === 'AbortError';
  }
  return (
    typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError'
  );
};

export const computeInFlightPercent = (loaded: number, total: number): number => {
  if (!Number.isFinite(loaded) || !Number.isFinite(total) || total <= 0 || loaded <= 0) {
    return 0;
  }
  return Math.min(MAX_IN_FLIGHT_PERCENT, Math.floor((loaded / total) * 100));
};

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

export const xhrPutObject = (input: PutObjectInput): Promise<void> =>
  new Promise((resolve, reject) => {
    const { url, blob, contentType, timeoutMs, signal, onProgress } = input;
    if (signal?.aborted) {
      reject(createAbortError(signal));
      return;
    }

    const xhr = new XMLHttpRequest();
    let settled = false;

    const settle = (done: () => void): void => {
      if (settled) {
        return;
      }
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      done();
    };

    const fail = (error: unknown): void => {
      settle(() => {
        reject(signal?.aborted ? createAbortError(signal) : error);
      });
    };

    const onAbort = (): void => {
      settle(() => {
        reject(createAbortError(signal));
      });
      xhr.abort();
    };

    xhr.open('PUT', url);
    xhr.timeout = timeoutMs ?? DEFAULT_UPLOAD_TIMEOUT_MS;
    xhr.withCredentials = false;
    xhr.setRequestHeader(
      'Content-Type',
      contentType || blob.type || DEFAULT_OCTET_STREAM_CONTENT_TYPE,
    );

    xhr.upload.addEventListener('progress', (event) => {
      if (settled || !event.lengthComputable || event.total <= 0 || signal?.aborted) {
        return;
      }
      const maxInFlightBytes = Math.floor((event.total * MAX_IN_FLIGHT_PERCENT) / 100);
      const clampedLoaded = Math.max(0, Math.min(event.loaded, maxInFlightBytes));
      onProgress?.({ loaded: clampedLoaded, total: event.total });
    });

    xhr.addEventListener('load', () => {
      if (signal?.aborted) {
        fail(createAbortError(signal));
      } else if (xhr.status >= HTTP_SUCCESS_MIN && xhr.status < HTTP_SUCCESS_MAX_EXCLUSIVE) {
        settle(resolve);
      } else {
        fail(
          new XhrUploadError(`文件上传失败（HTTP ${xhr.status}）`, {
            kind: 'http',
            status: xhr.status,
          }),
        );
      }
    });
    xhr.addEventListener('error', () => {
      fail(new XhrUploadError('文件上传失败，请检查网络连接', { kind: 'network' }));
    });
    xhr.addEventListener('timeout', () => {
      fail(new XhrUploadError('文件上传超时，请重试', { kind: 'timeout' }));
    });
    xhr.addEventListener('abort', () => {
      fail(createAbortError(signal));
    });
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      xhr.send(blob);
    } catch (error: unknown) {
      fail(error);
    }
  });
