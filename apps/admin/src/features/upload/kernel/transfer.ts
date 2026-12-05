export interface PutProgressEvent {
  readonly loaded: number;
  readonly total: number;
}

export interface PutBlobOptions {
  readonly signal?: AbortSignal;
  readonly timeout?: number;
  readonly contentType?: string;
  readonly onProgress?: (event: PutProgressEvent) => void;
}

export const DEFAULT_UPLOAD_TIMEOUT_MS = 120_000;
export const MAX_IN_FLIGHT_PERCENT = 99;

const abortReasonOf = (signal?: AbortSignal): unknown =>
  signal?.reason ?? new DOMException('上传已取消', 'AbortError');

export const isUploadAbortError = (error: unknown, signal?: AbortSignal): boolean =>
  Boolean(signal?.aborted) || (error instanceof DOMException && error.name === 'AbortError');

export const putBlobWithProgress = (
  url: string,
  blob: Blob,
  options: PutBlobOptions = {},
): Promise<void> =>
  new Promise((resolve, reject) => {
    const { signal, timeout, contentType, onProgress } = options;
    if (signal?.aborted) {
      reject(abortReasonOf(signal));
      return;
    }

    const xhr = new XMLHttpRequest();
    let settled = false;

    const settle = (done: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      done();
    };

    const fail = (error: unknown) => {
      settle(() => reject(signal?.aborted ? abortReasonOf(signal) : error));
    };

    const onAbort = () => {
      settle(() => reject(abortReasonOf(signal)));
      xhr.abort();
    };

    xhr.open('PUT', url);
    if (timeout !== undefined) {
      xhr.timeout = timeout;
    }
    xhr.withCredentials = false;
    const resolvedContentType = contentType ?? blob.type;
    if (resolvedContentType) {
      xhr.setRequestHeader('Content-Type', resolvedContentType);
    }

    xhr.upload.addEventListener('progress', (event) => {
      if (settled || !event.lengthComputable || event.total <= 0 || signal?.aborted) {
        return;
      }
      onProgress?.({ loaded: event.loaded, total: event.total });
    });

    xhr.addEventListener('load', () => {
      if (signal?.aborted) {
        fail(abortReasonOf(signal));
      } else if (xhr.status >= 200 && xhr.status < 300) {
        settle(resolve);
      } else {
        fail(new Error('文件上传失败，请重试'));
      }
    });
    xhr.addEventListener('error', () => fail(new Error('文件上传失败，请重试')));
    xhr.addEventListener('timeout', () => fail(new Error('上传超时，请重试')));
    xhr.addEventListener('abort', () => fail(abortReasonOf(signal)));
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      xhr.send(blob);
    } catch (error) {
      fail(error);
    }
  });

/** 使用浏览器上传事件获取实际发送进度；只有 COS 成功响应才算完成。 */
export const uploadWithProgress = (
  url: string,
  blob: Blob,
  signal: AbortSignal,
  progress: (percent: number) => void,
): Promise<void> =>
  putBlobWithProgress(url, blob, {
    signal,
    timeout: DEFAULT_UPLOAD_TIMEOUT_MS,
    contentType: blob.type || 'application/octet-stream',
    onProgress: ({ loaded, total }) => {
      progress(Math.min(MAX_IN_FLIGHT_PERCENT, Math.round((loaded / total) * 100)));
    },
  });
