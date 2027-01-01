import { describe, expect, it } from 'vitest';

import { UPLOAD_ENGINE_VITE_OPTIMIZE_DEPS_EXCLUDE } from '../../src/core/index.ts';

describe('@moelian/upload-engine/core smoke', () => {
  it('exposes Vite WASM optimizeDeps exclusions', () => {
    expect(UPLOAD_ENGINE_VITE_OPTIMIZE_DEPS_EXCLUDE).toContain('@jsquash/webp/encode');
    expect(UPLOAD_ENGINE_VITE_OPTIMIZE_DEPS_EXCLUDE).toContain('@jsquash/png/decode');
    expect(UPLOAD_ENGINE_VITE_OPTIMIZE_DEPS_EXCLUDE).toContain('@jsquash/jpeg/decode');
  });
});
