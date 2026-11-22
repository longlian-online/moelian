/** 使用浏览器上传事件获取实际发送进度；只有 COS 成功响应才算完成。 */
export function uploadWithProgress(
  url: string,
  blob: Blob,
  signal: AbortSignal,
  progress: (percent: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const xhr = new XMLHttpRequest();
    const cleanup = () => signal.removeEventListener('abort', abort);
    const fail = (error: unknown) => {
      cleanup();
      reject(error);
    };
    const abort = () => {
      xhr.abort();
      fail(signal.reason ?? new Error('上传已取消'));
    };
    xhr.open('PUT', url);
    xhr.timeout = 120_000;
    xhr.withCredentials = false;
    xhr.setRequestHeader('Content-Type', blob.type || 'application/octet-stream');
    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && !signal.aborted)
        progress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
    });
    xhr.addEventListener('load', () => {
      cleanup();
      if (signal.aborted) reject(signal.reason);
      else if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error('文件上传失败，请重试'));
    });
    xhr.addEventListener('error', () => fail(new Error('文件上传失败，请重试')));
    xhr.addEventListener('timeout', () => fail(new Error('上传超时，请重试')));
    xhr.addEventListener('abort', () => fail(signal.reason ?? new Error('上传已取消')));
    signal.addEventListener('abort', abort, { once: true });
    try {
      xhr.send(blob);
    } catch (error) {
      fail(error);
    }
  });
}
