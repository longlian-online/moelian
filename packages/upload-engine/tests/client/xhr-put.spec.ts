import { afterEach, describe, expect, it, vi } from 'vitest';

import { APP_ERRORS } from '@moelian/contracts/errors';

import { DEFAULT_TXT_SPLIT_REGEX_SOURCE } from '../../src/client/importer/index.ts';
import {
  defaultFormatErrorMessage,
  extractTransportErrorCode,
  extractTransportErrorStatus,
  isNonRetryableTransportError,
  NON_RETRYABLE_DOMAIN_CODES,
  normalizeTransportError,
  sanitizeErrorMessage,
} from '../../src/client/transport.ts';
import type { PutProgressEvent } from '../../src/client/transport.ts';
import {
  computeInFlightPercent,
  DEFAULT_UPLOAD_TIMEOUT_MS,
  formatTransferSpeed,
  isUploadAbortError,
  MAX_IN_FLIGHT_PERCENT,
  xhrPutObject,
  XhrUploadError,
} from '../../src/client/xhr-put.ts';
import { ADMIN_ASSET_ACCEPT } from '../../src/core/index.ts';

type EventListenerFn = (event: unknown) => void;

class FakeXhr {
  static instances: Array<FakeXhr> = [];

  method = '';
  url = '';
  timeout = 0;
  withCredentials = true;
  status = 0;
  aborted = false;
  sentBody: unknown = null;
  readonly headers: Record<string, string> = {};
  private readonly listeners = new Map<string, Array<EventListenerFn>>();
  private readonly uploadListeners = new Map<string, Array<EventListenerFn>>();

  readonly upload = {
    addEventListener: (type: string, listener: EventListenerFn): void => {
      const current = this.uploadListeners.get(type) ?? [];
      current.push(listener);
      this.uploadListeners.set(type, current);
    },
  };

  constructor() {
    FakeXhr.instances.push(this);
  }

  open(method: string, url: string): void {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(name: string, value: string): void {
    this.headers[name] = value;
  }

  addEventListener(type: string, listener: EventListenerFn): void {
    const current = this.listeners.get(type) ?? [];
    current.push(listener);
    this.listeners.set(type, current);
  }

  send(body: unknown): void {
    this.sentBody = body;
  }

  abort(): void {
    this.aborted = true;
    this.emit('abort', {});
  }

  emitUploadProgress(event: { lengthComputable: boolean; loaded: number; total: number }): void {
    for (const listener of this.uploadListeners.get('progress') ?? []) {
      listener(event);
    }
  }

  emit(type: string, event: unknown = {}): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

const getLastFakeXhr = (): FakeXhr => {
  const xhr = FakeXhr.instances.at(-1);
  if (!xhr) {
    throw new Error('Expected FakeXhr instance');
  }
  return xhr;
};

describe('xhrPutObject and transport helpers', () => {
  afterEach(() => {
    FakeXhr.instances = [];
    vi.unstubAllGlobals();
  });

  it('completes 200 PUT with withCredentials=false, default timeout, and 99% progress cap', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    const events: Array<PutProgressEvent> = [];
    const blob = new Blob(['hello-webp'], { type: 'image/webp' });

    const promise = xhrPutObject({
      url: 'https://cos.example.com/object?sign=secret-token',
      blob,
      contentType: 'image/webp',
      onProgress: (event) => {
        events.push(event);
      },
    });

    const xhr = getLastFakeXhr();
    expect(xhr.method).toBe('PUT');
    expect(xhr.withCredentials).toBe(false);
    expect(xhr.timeout).toBe(DEFAULT_UPLOAD_TIMEOUT_MS);
    expect(xhr.headers['Content-Type']).toBe('image/webp');
    expect(xhr.sentBody).toBe(blob);

    xhr.emitUploadProgress({ lengthComputable: false, loaded: 10, total: 100 });
    xhr.emitUploadProgress({ lengthComputable: true, loaded: 10, total: 0 });
    xhr.emitUploadProgress({ lengthComputable: true, loaded: 50, total: 100 });
    xhr.emitUploadProgress({ lengthComputable: true, loaded: 100, total: 100 });

    xhr.status = 200;
    xhr.emit('load');
    await promise;

    expect(events).toEqual([
      { loaded: 50, total: 100 },
      { loaded: MAX_IN_FLIGHT_PERCENT, total: 100 },
    ]);
    expect(computeInFlightPercent(100, 100)).toBe(MAX_IN_FLIGHT_PERCENT);
    expect(computeInFlightPercent(0, 100)).toBe(0);
  });

  it('rejects 403 as non-retryable and 503 as retryable without leaking presigned URL', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXhr);

    const p403 = xhrPutObject({
      url: 'https://cos.example.com/secret?q-signature=secret-value',
      blob: new Blob(['a']),
      contentType: 'application/octet-stream',
    });
    const xhr403 = getLastFakeXhr();
    xhr403.status = 403;
    xhr403.emit('load');

    const err403 = await p403.catch((error: unknown) => error);
    expect(err403).toBeInstanceOf(XhrUploadError);
    expect(extractTransportErrorStatus(err403)).toBe(403);
    expect(isNonRetryableTransportError(err403)).toBe(true);
    expect(defaultFormatErrorMessage(err403)).not.toContain('secret-value');

    const p503 = xhrPutObject({
      url: 'https://cos.example.com/secret?q-signature=secret-value',
      blob: new Blob(['a']),
      contentType: 'application/octet-stream',
    });
    const xhr503 = getLastFakeXhr();
    xhr503.status = 503;
    xhr503.emit('load');

    const err503 = await p503.catch((error: unknown) => error);
    expect(extractTransportErrorStatus(err503)).toBe(503);
    expect(isNonRetryableTransportError(err503)).toBe(false);
  });

  it('handles network error, timeout, pre-aborted signal, and in-flight abort', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXhr);

    const pNet = xhrPutObject({
      url: 'https://cos.example.com/net',
      blob: new Blob(['a']),
      contentType: 'image/webp',
    });
    getLastFakeXhr().emit('error');
    const netErr = await pNet.catch((error: unknown) => error);
    expect(netErr).toBeInstanceOf(XhrUploadError);
    expect(isNonRetryableTransportError(netErr)).toBe(false);

    const pTimeout = xhrPutObject({
      url: 'https://cos.example.com/timeout',
      blob: new Blob(['a']),
      contentType: 'image/webp',
      timeoutMs: 5000,
    });
    const xhrTimeout = getLastFakeXhr();
    expect(xhrTimeout.timeout).toBe(5000);
    xhrTimeout.emit('timeout');
    const timeoutErr = await pTimeout.catch((error: unknown) => error);
    expect(timeoutErr).toBeInstanceOf(XhrUploadError);
    expect(isNonRetryableTransportError(timeoutErr)).toBe(false);

    const preAborted = new AbortController();
    preAborted.abort();
    const preErr = await xhrPutObject({
      url: 'https://cos.example.com/pre-abort',
      blob: new Blob(['a']),
      contentType: 'image/webp',
      signal: preAborted.signal,
    }).catch((error: unknown) => error);
    expect(isUploadAbortError(preErr, preAborted.signal)).toBe(true);
    expect(isNonRetryableTransportError(preErr, preAborted.signal)).toBe(true);

    const midController = new AbortController();
    const pMid = xhrPutObject({
      url: 'https://cos.example.com/mid-abort',
      blob: new Blob(['a']),
      contentType: 'image/webp',
      signal: midController.signal,
    });
    const xhrMid = getLastFakeXhr();
    midController.abort();
    const midErr = await pMid.catch((error: unknown) => error);
    expect(xhrMid.aborted).toBe(true);
    expect(isUploadAbortError(midErr, midController.signal)).toBe(true);
  });

  it('classifies domain codes, normalizes non-Error values, and exposes asset accept/speed utils', () => {
    expect(NON_RETRYABLE_DOMAIN_CODES.has('UPLOAD_STATE_CONFLICT')).toBe(true);
    expect(NON_RETRYABLE_DOMAIN_CODES.has('RESOURCE_NOT_UPLOADED')).toBe(true);
    expect(extractTransportErrorCode({ code: 'UPLOAD_STATE_CONFLICT' })).toBe(
      'UPLOAD_STATE_CONFLICT',
    );
    expect(extractTransportErrorCode({ data: { code: 'RESOURCE_NOT_UPLOADED' } })).toBe(
      'RESOURCE_NOT_UPLOADED',
    );
    expect(isNonRetryableTransportError({ code: 'UPLOAD_STATE_CONFLICT' })).toBe(true);
    expect(isNonRetryableTransportError({ status: 408 })).toBe(false);
    expect(isNonRetryableTransportError({ status: 429 })).toBe(false);
    expect(isNonRetryableTransportError({ status: 400 })).toBe(true);

    const wrapped = normalizeTransportError({ code: 'UPLOAD_STATE_CONFLICT', status: 409 });
    expect(wrapped).toBeInstanceOf(Error);
    expect(extractTransportErrorCode(wrapped)).toBe('UPLOAD_STATE_CONFLICT');
    expect(extractTransportErrorStatus(wrapped)).toBe(409);

    expect(
      defaultFormatErrorMessage(new Error('Failed PUT https://cos.example.com/a?token=xyz')),
    ).toBe('Failed PUT [已脱敏链接]');
    expect(sanitizeErrorMessage('retry failed q-signature=abc123&token=secret999')).toBe(
      'retry failed q-signature=[已脱敏]&token=[已脱敏]',
    );
    expect(sanitizeErrorMessage('x-cos-security-token=sec_xyz')).toBe(
      'x-cos-security-token=[已脱敏]',
    );
    expect(defaultFormatErrorMessage({ code: 'UPLOAD_STATE_CONFLICT' })).toBe(
      APP_ERRORS.UPLOAD_STATE_CONFLICT.message,
    );

    expect(formatTransferSpeed(0)).toBe('0 B/s');
    expect(formatTransferSpeed(512)).toBe('512.00 B/s');
    expect(formatTransferSpeed(1536)).toBe('1.50 KB/s');
    expect(formatTransferSpeed(2 * 1024 * 1024)).toBe('2.00 MB/s');

    expect(ADMIN_ASSET_ACCEPT).toBe('image/webp,image/png,image/jpeg,image/avif');
    expect(new RegExp(DEFAULT_TXT_SPLIT_REGEX_SOURCE).test('第一章 起始')).toBe(true);

    for (const code of NON_RETRYABLE_DOMAIN_CODES) {
      expect(Object.hasOwn(APP_ERRORS, code)).toBe(true);
    }
  });
});
