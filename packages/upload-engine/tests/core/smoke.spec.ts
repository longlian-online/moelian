import { describe, expect, it } from 'vitest';

import {
  getUploadEngineCoreInfo,
  UPLOAD_ENGINE_PACKAGE_NAME,
  UPLOAD_ENGINE_VITE_OPTIMIZE_DEPS_EXCLUDE,
} from '../../src/core/index.ts';

describe('@moelian/upload-engine/core smoke', () => {
  it('returns core entry info and Vite WASM optimizeDeps exclusions', () => {
    expect(getUploadEngineCoreInfo()).toEqual({
      packageName: UPLOAD_ENGINE_PACKAGE_NAME,
      entry: 'core',
    });
    expect(UPLOAD_ENGINE_VITE_OPTIMIZE_DEPS_EXCLUDE).toContain('@jsquash/webp/encode');
  });
});
