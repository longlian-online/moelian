import { describe, expect, it } from 'vitest';

import { ContentType } from '@moelian/contracts/common';

import {
  createMemoryIdbStore,
  createUploadIdbStore,
  UPLOAD_ENGINE_DB_NAME,
  UPLOAD_ENGINE_DB_VERSION,
} from '../../src/client/idb-store.ts';
import type {
  PersistedUploadJobRecord,
  UploadIdbDatabaseLike,
} from '../../src/client/idb-store.ts';
import { createMemoryOpfsStore, createUploadOpfsStore } from '../../src/client/opfs-store.ts';
import type {
  OpfsDirectoryHandleLike,
  OpfsFileHandleLike,
  OpfsWritableLike,
} from '../../src/client/opfs-store.ts';

const makeJobRecord = (jobId: string, namespace: string): PersistedUploadJobRecord => ({
  jobId,
  namespace,
  mode: 'work',
  batchKey: null,
  sourceBundleName: null,
  workId: 42,
  replaceChapterId: null,
  autoPromote: false,
  autoPublish: false,
  publishWork: false,
  createdAt: 1_700_000_000_000,
  status: 'running',
  error: null,
  units: [
    {
      unitClientId: `unit-${jobId}`,
      requestId: `req-${jobId}`,
      stagingUnitId: null,
      version: null,
      title: '第1话',
      contentType: ContentType.Manga,
      sortHint: 0,
      sealed: false,
      opfsStaged: true,
      files: [
        {
          fileId: 'file_1',
          storageName: '000001.webp',
          originalName: '001.png',
          size: 128,
          kept: true,
        },
      ],
      uploadedFileNames: [],
      status: 'uploading',
      chapterId: null,
      pageCount: null,
      wordCount: null,
      published: false,
      needsReselect: false,
      error: null,
    },
  ],
});

const createNotFoundError = (name: string): DOMException =>
  new DOMException(`Entry not found: ${name}`, 'NotFoundError');

class FakeFileHandle implements OpfsFileHandleLike {
  readonly name: string;
  private content: Blob = new Blob();

  constructor(name: string) {
    this.name = name;
  }

  async getFile(): Promise<Blob> {
    return new File([this.content], this.name, { type: this.content.type });
  }

  async createWritable(): Promise<OpfsWritableLike> {
    let pending: Blob | null = null;
    return {
      write: async (data: Blob) => {
        pending = data;
      },
      close: async () => {
        if (pending !== null) {
          this.content = pending;
        }
      },
      abort: async () => {
        pending = null;
      },
    };
  }
}

class FakeDirectoryHandle implements OpfsDirectoryHandleLike {
  readonly name: string;
  private readonly dirs = new Map<string, FakeDirectoryHandle>();
  private readonly files = new Map<string, FakeFileHandle>();

  constructor(name: string) {
    this.name = name;
  }

  async getDirectoryHandle(
    name: string,
    options?: FileSystemGetDirectoryOptions,
  ): Promise<OpfsDirectoryHandleLike> {
    let dir = this.dirs.get(name);
    if (dir === undefined) {
      if (options?.create !== true) {
        throw createNotFoundError(name);
      }
      dir = new FakeDirectoryHandle(name);
      this.dirs.set(name, dir);
    }
    return dir;
  }

  async getFileHandle(
    name: string,
    options?: FileSystemGetFileOptions,
  ): Promise<OpfsFileHandleLike> {
    let file = this.files.get(name);
    if (file === undefined) {
      if (options?.create !== true) {
        throw createNotFoundError(name);
      }
      file = new FakeFileHandle(name);
      this.files.set(name, file);
    }
    return file;
  }

  async removeEntry(name: string): Promise<void> {
    if (!this.dirs.delete(name) && !this.files.delete(name)) {
      throw createNotFoundError(name);
    }
  }
}

describe('IDB and OPFS breakpoint storage stores', () => {
  it('isolates namespaces and handles SecurityError fallback gracefully in IDB store', async () => {
    expect(UPLOAD_ENGINE_DB_NAME).toBe('moelian-upload-engine');
    expect(UPLOAD_ENGINE_DB_VERSION).toBe(1);

    const backing = new Map<string, PersistedUploadJobRecord>();
    let closed = false;
    const fakeDb: UploadIdbDatabaseLike = {
      put: async (_store, value) => {
        backing.set(value.jobId, structuredClone(value));
      },
      get: async (_store, key) => backing.get(key),
      getAllFromIndex: async (_store, _index, namespace) =>
        [...backing.values()].filter((record) => record.namespace === namespace),
      delete: async (_store, key) => {
        backing.delete(key);
      },
      transaction: () => ({
        store: {
          delete: async (key: string) => {
            backing.delete(key);
          },
        },
        done: Promise.resolve(),
      }),
      close: () => {
        closed = true;
      },
    };

    const idb = createUploadIdbStore({ openDatabase: async () => fakeDb });
    await idb.putJob(makeJobRecord('j1', 'admin-1'));
    await idb.putJob(makeJobRecord('j2', 'admin-2'));

    expect((await idb.listJobsByNamespace('admin-1')).map((j) => j.jobId)).toEqual(['j1']);
    expect((await idb.listJobsByNamespace('admin-2')).map((j) => j.jobId)).toEqual(['j2']);
    expect((await idb.getJob('j1'))?.jobId).toBe('j1');

    await idb.clearNamespace('admin-1');
    expect(await idb.listJobsByNamespace('admin-1')).toEqual([]);
    expect((await idb.listJobsByNamespace('admin-2')).map((j) => j.jobId)).toEqual(['j2']);

    await idb.deleteJob('j2');
    expect(await idb.getJob('j2')).toBeUndefined();

    await idb.close();
    expect(closed).toBe(true);

    const degraded = createUploadIdbStore({
      openDatabase: async () => {
        throw new DOMException('Blocked in private mode', 'SecurityError');
      },
    });
    await degraded.putJob(makeJobRecord('j-fallback', 'admin-9'));
    expect((await degraded.getJob('j-fallback'))?.jobId).toBe('j-fallback');
    await degraded.close();

    const mem = createMemoryIdbStore();
    await mem.putJob(makeJobRecord('j-mem', 'ns-a'));
    await mem.clearNamespace('ns-a');
    expect(await mem.listJobsByNamespace('ns-a')).toEqual([]);
  });

  it('writes, reads, verifies, deletes units, isolates non-ASCII namespaces, and degrades on SecurityError in OPFS store', async () => {
    const fakeRoot = new FakeDirectoryHandle('origin-root');
    const opfs = createUploadOpfsStore({
      getRootDirectory: async () => fakeRoot,
    });

    expect(await opfs.isAvailable()).toBe(true);

    const blob1 = new Blob(['page-1-bytes'], { type: 'image/webp' });
    const blob2 = new Blob(['page-2-bytes'], { type: 'image/webp' });
    await opfs.writeFile('admin-1', 'unit-a', '000001.webp', blob1);
    await opfs.writeFile('admin-1', 'unit-a', '000002.webp', blob2);
    await opfs.writeFile('admin-2', 'unit-b', '000001.webp', blob1);
    await opfs.writeFile('汉化组甲', 'unit-c', '000001.webp', blob1);
    await opfs.writeFile('汉化组乙', 'unit-c', '000001.webp', blob2);

    expect(await opfs.hasAllFiles('admin-1', 'unit-a', ['000001.webp', '000002.webp'])).toBe(true);
    expect(await opfs.hasAllFiles('admin-1', 'unit-a', ['000001.webp', 'missing.webp'])).toBe(
      false,
    );
    expect(await (await opfs.readFile('admin-1', 'unit-a', '000001.webp'))?.text()).toBe(
      'page-1-bytes',
    );
    expect(await (await opfs.readFile('汉化组甲', 'unit-c', '000001.webp'))?.text()).toBe(
      'page-1-bytes',
    );
    expect(await (await opfs.readFile('汉化组乙', 'unit-c', '000001.webp'))?.text()).toBe(
      'page-2-bytes',
    );

    await opfs.deleteUnit('admin-1', 'unit-a');
    expect(await opfs.readFile('admin-1', 'unit-a', '000001.webp')).toBeNull();
    expect(await opfs.hasAllFiles('admin-2', 'unit-b', ['000001.webp'])).toBe(true);

    await opfs.deleteUnit('admin-1', 'nonexistent');

    await opfs.clearNamespace('admin-2');
    expect(await opfs.readFile('admin-2', 'unit-b', '000001.webp')).toBeNull();

    const degraded = createUploadOpfsStore({
      getRootDirectory: async () => {
        throw new DOMException('OPFS unavailable', 'SecurityError');
      },
    });
    expect(await degraded.isAvailable()).toBe(false);
    await degraded.writeFile('admin-1', 'unit-x', '000001.webp', blob1);
    expect(await (await degraded.readFile('admin-1', 'unit-x', '000001.webp'))?.text()).toBe(
      'page-1-bytes',
    );
    await degraded.deleteUnit('admin-1', 'unit-x');
    expect(await degraded.readFile('admin-1', 'unit-x', '000001.webp')).toBeNull();

    const mem = createMemoryOpfsStore({ available: true });
    expect(await mem.isAvailable()).toBe(true);
    await mem.writeFile('ns', 'u1', 'a.webp', blob1);
    await mem.clearNamespace('ns');
    expect(await mem.readFile('ns', 'u1', 'a.webp')).toBeNull();
  });
});
