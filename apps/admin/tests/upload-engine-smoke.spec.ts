import { describe, expect, it } from 'vitest';

import { createWasmWorkerProbe, getUploadEngineClientInfo } from '@moelian/upload-engine/client';
import type { WasmWorkerProbeHandle } from '@moelian/upload-engine/client';
import { UPLOAD_ENGINE_PACKAGE_NAME } from '@moelian/upload-engine/core';

describe('@moelian/admin upload-engine smoke', () => {
  it('resolves @moelian/upload-engine/client exports and types', () => {
    const factory: () => WasmWorkerProbeHandle = createWasmWorkerProbe;

    expect(getUploadEngineClientInfo()).toEqual({
      packageName: UPLOAD_ENGINE_PACKAGE_NAME,
      entry: 'client',
    });
    expect(typeof factory).toBe('function');
  });
});
