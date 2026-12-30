import { DEFAULT_OCTET_STREAM_CONTENT_TYPE } from '../core/mime.ts';
import { DEFAULT_UPLOAD_TIMEOUT_MS, MAX_IN_FLIGHT_PERCENT } from '../core/upload-utils.ts';
import type { PutObjectInput } from './transport.ts';

export {
  computeInFlightPercent,
  DEFAULT_UPLOAD_TIMEOUT_MS,
  formatByteLimit,
  formatTransferSpeed,
  isUploadAbortError,
  MAX_IN_FLIGHT_PERCENT,
} from '../core/upload-utils.ts';

const HTTP_SUCCESS_MIN = 200;
const HTTP_SUCCESS_MAX_EXCLUSIVE = 300;

export type XhrUploadErrorKind = 'http' | 'network' | 'timeout';

export interface XhrUploadErrorOptions extends ErrorOptions {
  kind: XhrUploadErrorKind;
  status?: number;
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
