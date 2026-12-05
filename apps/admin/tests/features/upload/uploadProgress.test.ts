import { afterEach, expect, it, vi } from 'vitest';

import {
  isUploadAbortError,
  putBlobWithProgress,
  uploadWithProgress,
} from '@/features/upload/kernel/transfer';
import type { PutBlobOptions, PutProgressEvent } from '@/features/upload/kernel/transfer';

interface ProgressLikeEvent {
  lengthComputable: boolean;
  loaded: number;
  total: number;
}

class Request {
  static current: Request;
  private progressListeners: Array<(event: ProgressLikeEvent) => void> = [];
  private listeners: Record<string, Array<() => void>> = {};
  upload = {
    addEventListener: (type: string, listener: (event: ProgressLikeEvent) => void) => {
      if (type === 'progress') {
        this.progressListeners.push(listener);
      }
    },
    emitProgress: (event: ProgressLikeEvent) => {
      this.progressListeners.forEach((listener) => listener(event));
    },
  };
  status = 200;
  timeout = 0;
  withCredentials = true;
  open = vi.fn<(method: string, url: string) => void>();
  setRequestHeader = vi.fn<(name: string, value: string) => void>();
  send = vi.fn<(body?: Blob) => void>();
  abort = vi.fn<() => void>(() => this.emit('abort'));

  constructor() {
    Request.current = this;
  }

  addEventListener(type: string, listener: () => void) {
    this.listeners[type] ??= [];
    this.listeners[type].push(listener);
  }

  emit(type: string) {
    this.listeners[type]?.forEach((listener) => listener());
  }
}

afterEach(() => vi.unstubAllGlobals());

it('uploadWithProgress 按发送字节报告进度、封顶 99% 并应用默认 Content-Type 与 120s 超时', async () => {
  vi.stubGlobal('XMLHttpRequest', Request);
  const progress = vi.fn<(percent: number) => void>();
  const pending = uploadWithProgress(
    'https://cos.test/file',
    new Blob(['1234']),
    new AbortController().signal,
    progress,
  );
  expect(Request.current.timeout).toBe(120_000);
  expect(Request.current.withCredentials).toBe(false);
  expect(Request.current.setRequestHeader).toHaveBeenCalledWith(
    'Content-Type',
    'application/octet-stream',
  );
  Request.current.upload.emitProgress({
    lengthComputable: true,
    loaded: 2,
    total: 4,
  });
  expect(progress).toHaveBeenLastCalledWith(50);
  Request.current.upload.emitProgress({
    lengthComputable: true,
    loaded: 4,
    total: 4,
  });
  expect(progress).toHaveBeenLastCalledWith(99);
  Request.current.emit('load');
  await pending;
});

it('失败响应和取消不会被当作上传成功', async () => {
  vi.stubGlobal('XMLHttpRequest', Request);
  const controller = new AbortController();
  const pending = uploadWithProgress(
    'https://cos.test/file',
    new Blob(['x']),
    controller.signal,
    vi.fn<(percent: number) => void>(),
  );
  controller.abort();
  await expect(pending).rejects.toThrow(DOMException);
  expect(Request.current.abort).toHaveBeenCalled();

  const second = uploadWithProgress(
    'https://cos.test/file',
    new Blob(['x']),
    new AbortController().signal,
    vi.fn<(percent: number) => void>(),
  );
  Request.current.status = 403;
  Request.current.emit('load');
  await expect(second).rejects.toThrow('文件上传失败，请重试');
});

it('putBlobWithProgress 过滤不可计算进度、支持自定义 Content-Type 并阻止结束后晚到回调', async () => {
  vi.stubGlobal('XMLHttpRequest', Request);
  const events: Array<PutProgressEvent> = [];
  const options: PutBlobOptions = {
    contentType: 'image/webp',
    onProgress: (event) => events.push(event),
  };
  const pending = putBlobWithProgress('https://cos.test/raw', new Blob(['abcd']), options);
  expect(Request.current.timeout).toBe(0);
  expect(Request.current.setRequestHeader).toHaveBeenCalledWith('Content-Type', 'image/webp');
  Request.current.upload.emitProgress({ lengthComputable: false, loaded: 2, total: 4 });
  Request.current.upload.emitProgress({ lengthComputable: true, loaded: 0, total: 0 });
  Request.current.upload.emitProgress({ lengthComputable: true, loaded: 4, total: 4 });
  expect(events).toEqual([{ loaded: 4, total: 4 }]);
  Request.current.emit('load');
  await pending;

  Request.current.upload.emitProgress({ lengthComputable: true, loaded: 4, total: 4 });
  expect(events).toHaveLength(1);
});

it('putBlobWithProgress 正确处理超时、XHR 取消与自定义 signal.reason', async () => {
  vi.stubGlobal('XMLHttpRequest', Request);

  const timedOut = putBlobWithProgress('https://cos.test/timeout', new Blob(['x']), {
    timeout: 5000,
  });
  expect(Request.current.timeout).toBe(5000);
  Request.current.emit('timeout');
  await expect(timedOut).rejects.toThrow('上传超时，请重试');

  const aborted = putBlobWithProgress('https://cos.test/abort', new Blob(['x']));
  Request.current.emit('abort');
  await expect(aborted).rejects.toSatisfy((error) => isUploadAbortError(error));

  const customController = new AbortController();
  const customAborted = putBlobWithProgress('https://cos.test/custom', new Blob(['x']), {
    signal: customController.signal,
  });
  customController.abort('manual-stop');
  await expect(customAborted).rejects.toSatisfy((error) =>
    isUploadAbortError(error, customController.signal),
  );
});
