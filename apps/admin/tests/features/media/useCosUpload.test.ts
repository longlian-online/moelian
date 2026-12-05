import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { uploadResource } from '@/features/media/upload-resource';
import type {
  UploadProgress,
  UploadResourceOptions,
  UploadResourceResult,
} from '@/features/media/upload-resource';
import { DEFAULT_UPLOAD_TIMEOUT_MS } from '@/features/upload/kernel/transfer';
import { ADMIN_RESOURCE_ALLOWED_EXTS, ADMIN_RESOURCE_MAX_BYTES } from '@moelian/contracts/admin';

const mockCreateResource = vi.hoisted(() =>
  vi.fn<
    (
      input: {
        readonly body: { readonly type: string; readonly ext: string; readonly size: number };
      },
      options?: { readonly signal?: AbortSignal },
    ) => Promise<{ readonly id: number; readonly url: string }>
  >(),
);

vi.mock('@/lib/orpc', () => ({
  isSessionInvalidatedError: () => false,
  orpcClient: {
    admin: {
      resources: {
        create: mockCreateResource,
      },
    },
  },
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
  mockCreateResource.mockResolvedValue({ id, url });
};

beforeEach(() => {
  MockXMLHttpRequest.reset();
  mockCreateResource.mockReset();
  vi.stubGlobal('XMLHttpRequest', MockXMLHttpRequest);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('uploadResource (oRPC 预签名直传与公共 XHR 传输)', () => {
  it('发起 PUT 直传、同毫秒不丢弃字节并准确上报速率，收到 2xx 后返回 { resourceId, url }', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const startMs = Date.parse('2026-11-24T00:00:00.000Z');
    vi.setSystemTime(startMs);
    mockPresignedResponse(99, 'https://cos.test/cover.webp');

    const file = new File([new Uint8Array(2048)], 'cover.webp', { type: 'image/webp' });
    const onProgress = vi.fn<(progress: UploadProgress) => void>();
    const options: UploadResourceOptions = { onProgress };

    const pending = uploadResource(file, 'Cover', options);
    const xhr = await MockXMLHttpRequest.waitForNext();

    expect(mockCreateResource).toHaveBeenCalledWith(
      { body: { type: 'Cover', ext: 'webp', size: 2048 } },
      undefined,
    );
    expect(xhr.open).toHaveBeenCalledWith('PUT', 'https://cos.test/cover.webp');
    expect(xhr.withCredentials).toBe(false);
    expect(xhr.timeout).toBe(DEFAULT_UPLOAD_TIMEOUT_MS);
    expect(xhr.setRequestHeader).toHaveBeenCalledWith('Content-Type', 'image/webp');
    expect(xhr.send).toHaveBeenCalledWith(file);

    xhr.upload.emitProgress({ lengthComputable: true, loaded: 512, total: 2048 });
    expect(onProgress).toHaveBeenLastCalledWith({
      percent: 25,
      speed: '0 B/s',
      loaded: 512,
      total: 2048,
    });

    vi.setSystemTime(startMs + 1000);
    xhr.upload.emitProgress({ lengthComputable: true, loaded: 2048, total: 2048 });
    expect(onProgress).toHaveBeenLastCalledWith({
      percent: 99,
      speed: '2.00 KB/s',
      loaded: 2048,
      total: 2048,
    });

    xhr.emit('load');
    const result: UploadResourceResult = await pending;
    expect(onProgress).toHaveBeenLastCalledWith({
      percent: 100,
      speed: '2.00 KB/s',
      loaded: 2048,
      total: 2048,
    });
    expect(result).toEqual({
      resourceId: 99,
      url: 'https://cos.test/cover.webp',
    });
  });

  it('文件缺少 MIME type 时不发送空的 Content-Type 头', async () => {
    mockPresignedResponse();
    const file = new File(['hello'], 'cover.webp', { type: '' });

    const pending = uploadResource(file, 'Avatar');
    const xhr = await MockXMLHttpRequest.waitForNext();

    expect(xhr.setRequestHeader).not.toHaveBeenCalled();

    xhr.emit('load');
    await expect(pending).resolves.toEqual({
      resourceId: 42,
      url: 'https://cos.test/upload-target',
    });
  });

  it('预先取消时直接中止，不调用预签名接口也不发起 XHR', async () => {
    const file = new File(['abc'], 'cover.png', { type: 'image/png' });
    const preAborted = new AbortController();
    preAborted.abort();

    await expect(uploadResource(file, 'Cover', { signal: preAborted.signal })).rejects.toThrow(
      '用户取消了上传',
    );
    expect(mockCreateResource).not.toHaveBeenCalled();
    expect(MockXMLHttpRequest.current).toBeNull();
  });

  it('获取预签名 URL 途中取消时抛出“用户取消了上传”', async () => {
    const file = new File(['abc'], 'cover.png', { type: 'image/png' });
    const controller = new AbortController();
    mockCreateResource.mockImplementation(async () => {
      controller.abort();
      throw new Error('aborted');
    });

    await expect(uploadResource(file, 'Cover', { signal: controller.signal })).rejects.toThrow(
      '用户取消了上传',
    );
    expect(MockXMLHttpRequest.current).toBeNull();
  });

  it('上传途中取消与自定义 reason 取消均抛出“用户取消了上传”', async () => {
    mockPresignedResponse();
    const file = new File(['abc'], 'cover.png', { type: 'image/png' });
    const controller = new AbortController();

    const pending = uploadResource(file, 'Cover', { signal: controller.signal });
    const xhr = await MockXMLHttpRequest.waitForNext();

    controller.abort('user-clicked-cancel');
    await expect(pending).rejects.toThrow('用户取消了上传');
    expect(xhr.abort).toHaveBeenCalledTimes(1);
  });

  it('非 2xx 响应拒绝上传', async () => {
    mockPresignedResponse();
    const file = new File(['abc'], 'cover.png', { type: 'image/png' });

    const pending = uploadResource(file, 'Cover');
    const xhr = await MockXMLHttpRequest.waitForNext();
    xhr.status = 403;
    xhr.emit('load');

    await expect(pending).rejects.toThrow('文件上传失败，请重试');
  });

  it('网络异常拒绝上传', async () => {
    mockPresignedResponse();
    const file = new File(['abc'], 'cover.png', { type: 'image/png' });

    const pending = uploadResource(file, 'Cover');
    const xhr = await MockXMLHttpRequest.waitForNext();
    xhr.emit('error');

    await expect(pending).rejects.toThrow('文件上传失败，请重试');
  });

  it('达到 120s 超时后拒绝上传', async () => {
    mockPresignedResponse();
    const file = new File(['abc'], 'cover.png', { type: 'image/png' });

    const pending = uploadResource(file, 'Cover');
    const xhr = await MockXMLHttpRequest.waitForNext();
    expect(xhr.timeout).toBe(120_000);
    xhr.emit('timeout');

    await expect(pending).rejects.toThrow('上传超时，请重试');
  });

  it('预签名接口失败时拒绝上传', async () => {
    const file = new File(['abc'], 'cover.png', { type: 'image/png' });
    mockCreateResource.mockRejectedValue(new Error('boom'));

    await expect(uploadResource(file, 'Cover')).rejects.toThrow('获取上传URL失败');
  });

  it('体积超过 10MB 或后缀不在白名单时提前拦截，不发起预签名请求', async () => {
    expect(ADMIN_RESOURCE_ALLOWED_EXTS).toEqual(['webp', 'png', 'jpg', 'jpeg', 'avif']);

    const oversized = new File(['x'], 'huge.webp', { type: 'image/webp' });
    Object.defineProperty(oversized, 'size', { value: ADMIN_RESOURCE_MAX_BYTES + 1 });
    await expect(uploadResource(oversized, 'Cover')).rejects.toThrow('图片不能超过 10MB');

    const unsupported = new File(['hello'], 'archive.exe', { type: 'application/octet-stream' });
    await expect(uploadResource(unsupported, 'Avatar')).rejects.toThrow(
      '仅支持 WebP、PNG、JPG、AVIF 格式图片',
    );
    expect(mockCreateResource).not.toHaveBeenCalled();
  });
});
