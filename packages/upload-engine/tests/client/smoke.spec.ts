import { BlobReader, TextWriter, ZipReader } from '@zip.js/zip.js';
import { describe, expect, it } from 'vitest';

import {
  createProbeZipBlob,
  createWasmWorkerProbe,
  getUploadEngineClientInfo,
} from '../../src/client/index.ts';
import { UPLOAD_ENGINE_PACKAGE_NAME } from '../../src/core/index.ts';

describe('@moelian/upload-engine/client smoke', () => {
  it('returns client entry info and exposes worker probe factory', () => {
    expect(getUploadEngineClientInfo()).toEqual({
      packageName: UPLOAD_ENGINE_PACKAGE_NAME,
      entry: 'client',
    });
    expect(typeof createWasmWorkerProbe).toBe('function');
  });

  it('round-trips a UTF-8 ZIP blob using ZipWriter and ZipReader without sub-workers', async () => {
    const zipBlob = await createProbeZipBlob();
    const reader = new ZipReader(new BlobReader(zipBlob), { useWebWorkers: false });
    try {
      const entries = await reader.getEntries();
      expect(entries).toHaveLength(1);
      const firstFile = entries.find((entry) => !entry.directory);
      expect(firstFile).toBeDefined();
      if (!firstFile) {
        return;
      }
      expect(firstFile.filename).toBe('gate1/你好.txt');
      expect(await firstFile.getData(new TextWriter('utf-8'))).toBe('moelian-wasm-ok');
    } finally {
      await reader.close();
    }
  });
});
