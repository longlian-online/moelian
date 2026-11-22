import { afterEach, expect, it, vi } from 'vitest';

import { uploadWithProgress } from '~/utils/upload/transfer';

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
      if (type === 'progress') this.progressListeners.push(listener);
    },
    emitProgress: (event: ProgressLikeEvent) => {
      this.progressListeners.forEach((listener) => listener(event));
    },
  };
  status = 200;
  timeout = 0;
  withCredentials = false;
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
it('按发送字节报告进度，收到成功响应后才完成', async () => {
  vi.stubGlobal('XMLHttpRequest', Request);
  const progress = vi.fn<(percent: number) => void>();
  const pending = uploadWithProgress(
    'https://cos.test/file',
    new Blob(['1234']),
    new AbortController().signal,
    progress,
  );
  Request.current.upload.emitProgress({
    lengthComputable: true,
    loaded: 2,
    total: 4,
  });
  expect(progress).toHaveBeenLastCalledWith(50);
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
