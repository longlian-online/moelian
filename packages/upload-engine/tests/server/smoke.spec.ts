import { describe, expect, it } from 'vitest';

import { UPLOAD_ENGINE_PACKAGE_NAME } from '../../src/core/index.ts';
import { getUploadEngineServerInfo } from '../../src/server/index.ts';

describe('@moelian/upload-engine/server smoke', () => {
  it('returns server entry info', () => {
    expect(getUploadEngineServerInfo()).toEqual({
      packageName: UPLOAD_ENGINE_PACKAGE_NAME,
      entry: 'server',
    });
  });
});
