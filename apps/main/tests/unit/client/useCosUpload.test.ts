import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { uploadToCos } from '~/composables/useCosUpload';
import type { UploadProgress } from '~/composables/useCosUpload';

interface MockFetchResponse {
  data: { value: { data: { id: number; url: string; fileUrl: string } } | null };
  error: { value: Error | null };
}

const mockUseApiFetch = vi.hoisted(() =>
  vi.fn<(url: string, options: Record<string, unknown>) => Promise<MockFetchResponse>>(),
);

vi.mock('~/composables/useApiFetch', () => ({
  useApiFetch: mockUseApiFetch,
}));

interface ProgressLikeEvent {
  lengthComputable: boolean;
  loaded: number;
  total: number;
}

class MockXMLHttpRequest {
  static current: MockXMLHttpRequest | null = null;
  private static onCreate: ((xhr: MockXMLHttpRequest) => void) | null = null;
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
  withCredentials = true;
  open = vi.fn<(method: string, url: string) => void>();
  setRequestHeader = vi.fn<(name: string, value: string) => void>();
  send = vi.fn<(body?: Blob) => void>();
  abort = vi.fn<() => void>(() => this.emit('abort'));

  constructor() {
    MockXMLHttpRequest.current = this;
    MockXMLHttpRequest.onCreate?.(this);
    MockXMLHttpRequest.onCreate = null;
  }

  static reset() {
    MockXMLHttpRequest.current = null;
    MockXMLHttpRequest.onCreate = null;
  }

  static waitForNext(): Promise<MockXMLHttpRequest> {
    if (MockXMLHttpRequest.current) {
      return Promise.resolve(MockXMLHttpRequest.current);
    }
    return new Promise((resolve) => {
      MockXMLHttpRequest.onCreate = resolve;
    });
  }

  addEventListener(type: string, listener: () => void) {
    this.listeners[type] ??= [];
    this.listeners[type].push(listener);
  }

  emit(type: string) {
    this.listeners[type]?.forEach((listener) => listener());
  }
}

const mockPresignedResponse = (id = 42, url = 'https://cos.test/upload-target') => {
  mockUseApiFetch.mockResolvedValue({
    data: { value: { data: { id, url, fileUrl: 'https://cos.test/file' } } },
    error: { value: null },
  });
};

beforeEach(() => {
  MockXMLHttpRequest.reset();
  mockUseApiFetch.mockReset();
  vi.stubGlobal('XMLHttpRequest', MockXMLHttpRequest);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('uploadToCos (复用公共 XHR 传输底层)', () => {
  it('发起 PUT 直传、同毫秒不丢弃字节并准确上报速率，收到 2xx 后返回资源 ID', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const startMs = Date.parse('2026-11-24T00:00:00.000Z');
    vi.setSystemTime(startMs);
    mockPresignedResponse(99, 'https://cos.test/cover.webp');

    const file = new File([new Uint8Array(2048)], 'cover.webp', { type: 'image/webp' });
    const onProgress = vi.fn<(progress: UploadProgress) => void>();

    const pending = uploadToCos(file, '/api/admin/resource', 'Cover', onProgress);
    const xhr = await MockXMLHttpRequest.waitForNext();

    expect(xhr.open).toHaveBeenCalledWith('PUT', 'https://cos.test/cover.webp');
    expect(xhr.withCredentials).toBe(false);
    expect(xhr.timeout).toBe(120_000);
    expect(xhr.setRequestHeader).toHaveBeenCalledWith('Content-Type', 'image/webp');
    expect(xhr.send).toHaveBeenCalledWith(file);

    // 同一毫秒触发时速度回退为 0 B/s 且不丢弃 512 字节采样锚点
    xhr.upload.emitProgress({ lengthComputable: true, loaded: 512, total: 2048 });
    expect(onProgress).toHaveBeenLastCalledWith({
      percent: 25,
      speed: '0 B/s',
      loaded: 512,
      total: 2048,
    });

    // 1 秒后累计上传 2048 字节 -> 2.00 KB/s（含同毫秒内已发送的 512 字节）
    vi.setSystemTime(startMs + 1000);
    xhr.upload.emitProgress({ lengthComputable: true, loaded: 2048, total: 2048 });
    expect(onProgress).toHaveBeenLastCalledWith({
      percent: 100,
      speed: '2.00 KB/s',
      loaded: 2048,
      total: 2048,
    });

    xhr.emit('load');
    await expect(pending).resolves.toBe(99);
  });

  it('文件缺少 MIME type 时不发送空的 Content-Type 头', async () => {
    mockPresignedResponse();
    const file = new File(['hello'], 'raw.bin', { type: '' });

    const pending = uploadToCos(file, '/api/admin/resource', 'Cover');
    const xhr = await MockXMLHttpRequest.waitForNext();

    expect(xhr.setRequestHeader).not.toHaveBeenCalled();

    xhr.emit('load');
    await expect(pending).resolves.toBe(42);
  });

  it('预先取消时直接中止，不调用预签名接口也不发起 XHR', async () => {
    const file = new File(['abc'], 'cover.png', { type: 'image/png' });
    const preAborted = new AbortController();
    preAborted.abort();

    await expect(
      uploadToCos(file, '/api/admin/resource', 'Cover', undefined, preAborted.signal),
    ).rejects.toThrow('用户取消了上传');
    expect(mockUseApiFetch).not.toHaveBeenCalled();
    expect(MockXMLHttpRequest.current).toBeNull();
  });

  it('获取预签名 URL 途中取消时抛出“用户取消了上传”', async () => {
    const file = new File(['abc'], 'cover.png', { type: 'image/png' });
    const controller = new AbortController();
    mockUseApiFetch.mockImplementation(async () => {
      controller.abort();
      return { data: { value: null }, error: { value: new Error('aborted') } };
    });

    await expect(
      uploadToCos(file, '/api/admin/resource', 'Cover', undefined, controller.signal),
    ).rejects.toThrow('用户取消了上传');
    expect(MockXMLHttpRequest.current).toBeNull();
  });

  it('上传途中取消与自定义 reason 取消均抛出“用户取消了上传”', async () => {
    mockPresignedResponse();
    const file = new File(['abc'], 'cover.png', { type: 'image/png' });
    const controller = new AbortController();

    const pending = uploadToCos(file, '/api/admin/resource', 'Cover', undefined, controller.signal);
    const xhr = await MockXMLHttpRequest.waitForNext();

    controller.abort('user-clicked-cancel');
    await expect(pending).rejects.toThrow('用户取消了上传');
    expect(xhr.abort).toHaveBeenCalledTimes(1);
  });

  it('非 2xx 响应拒绝上传', async () => {
    mockPresignedResponse();
    const file = new File(['abc'], 'cover.png', { type: 'image/png' });

    const pending = uploadToCos(file, '/api/admin/resource', 'Cover');
    const xhr = await MockXMLHttpRequest.waitForNext();
    xhr.status = 403;
    xhr.emit('load');

    await expect(pending).rejects.toThrow('文件上传失败，请重试');
  });

  it('网络异常拒绝上传', async () => {
    mockPresignedResponse();
    const file = new File(['abc'], 'cover.png', { type: 'image/png' });

    const pending = uploadToCos(file, '/api/admin/resource', 'Cover');
    const xhr = await MockXMLHttpRequest.waitForNext();
    xhr.emit('error');

    await expect(pending).rejects.toThrow('文件上传失败，请重试');
  });

  it('达到 120s 超时后拒绝上传', async () => {
    mockPresignedResponse();
    const file = new File(['abc'], 'cover.png', { type: 'image/png' });

    const pending = uploadToCos(file, '/api/admin/resource', 'Cover');
    const xhr = await MockXMLHttpRequest.waitForNext();
    expect(xhr.timeout).toBe(120_000);
    xhr.emit('timeout');

    await expect(pending).rejects.toThrow('上传超时，请重试');
  });

  it('预签名接口失败时拒绝上传', async () => {
    const file = new File(['abc'], 'cover.png', { type: 'image/png' });
    mockUseApiFetch.mockResolvedValue({
      data: { value: null },
      error: { value: new Error('boom') },
    });

    await expect(uploadToCos(file, '/api/admin/resource', 'Cover')).rejects.toThrow(
      '获取上传URL失败',
    );
  });
});
