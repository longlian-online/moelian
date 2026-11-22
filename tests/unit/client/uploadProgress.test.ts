import { afterEach, expect, it, vi } from 'vitest';

import { uploadWithProgress } from '~/utils/upload/transfer';
class Request {
  static current: Request;
  upload = {
    onprogress: null as
      | ((event: { lengthComputable: boolean; loaded: number; total: number }) => void)
      | null,
  };
  status = 200;
  timeout = 0;
  withCredentials = false;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  onabort: (() => void) | null = null;
  open = vi.fn();
  setRequestHeader = vi.fn();
  send = vi.fn();
  abort = vi.fn(() => this.onabort?.());
  constructor() {
    Request.current = this;
  }
}
afterEach(() => vi.unstubAllGlobals());
it('按发送字节报告进度，收到成功响应后才完成', async () => {
  vi.stubGlobal('XMLHttpRequest', Request);
  const progress = vi.fn();
  const pending = uploadWithProgress(
    'https://cos.test/file',
    new Blob(['1234']),
    new AbortController().signal,
    progress,
  );
  Request.current.upload.onprogress?.({
    lengthComputable: true,
    loaded: 2,
    total: 4,
  });
  expect(progress).toHaveBeenLastCalledWith(50);
  Request.current.onload?.();
  await pending;
});
it('失败响应和取消不会被当作上传成功', async () => {
  vi.stubGlobal('XMLHttpRequest', Request);
  const controller = new AbortController();
  const pending = uploadWithProgress(
    'https://cos.test/file',
    new Blob(['x']),
    controller.signal,
    vi.fn(),
  );
  const failed = expect(pending).rejects.toThrow();
  controller.abort();
  await failed;
  expect(Request.current.abort).toHaveBeenCalled();
  const second = uploadWithProgress(
    'https://cos.test/file',
    new Blob(['x']),
    new AbortController().signal,
    vi.fn(),
  );
  Request.current.status = 403;
  Request.current.onload?.();
  await expect(second).rejects.toThrow();
});
