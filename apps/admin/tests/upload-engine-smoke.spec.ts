import { describe, expect, it } from 'vitest';

import {
  ADMIN_ASSET_ACCEPT,
  createUploadEngine,
  DEFAULT_TXT_SPLIT_REGEX_SOURCE,
  DEFAULT_UPLOAD_TIMEOUT_MS,
  formatTransferSpeed,
  isUploadAbortError,
} from '@moelian/upload-engine/client';
import type {
  UploadEngine,
  UploadEngineDeps,
  UploadTransport,
} from '@moelian/upload-engine/client';
import { UPLOAD_ENGINE_PACKAGE_NAME } from '@moelian/upload-engine/core';

describe('@moelian/admin upload-engine smoke', () => {
  it('resolves @moelian/upload-engine/client formal exports and types', () => {
    const factory: (deps: UploadEngineDeps) => UploadEngine = createUploadEngine;
    const typeCheck: { readonly transport?: UploadTransport } = {};

    expect(UPLOAD_ENGINE_PACKAGE_NAME).toBe('@moelian/upload-engine');
    expect(typeof factory).toBe('function');
    expect(ADMIN_ASSET_ACCEPT).toContain('image/webp');
    expect(DEFAULT_UPLOAD_TIMEOUT_MS).toBeGreaterThan(0);
    expect(new RegExp(DEFAULT_TXT_SPLIT_REGEX_SOURCE)).toBeInstanceOf(RegExp);
    expect(formatTransferSpeed(1024)).toBe('1.00 KB/s');
    expect(isUploadAbortError(new DOMException('cancel', 'AbortError'))).toBe(true);
    expect(typeCheck).toEqual({});
  });
});
