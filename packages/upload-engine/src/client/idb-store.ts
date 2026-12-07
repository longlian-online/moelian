import { openDB } from 'idb';
import type { DBSchema, IDBPDatabase } from 'idb';

import type { StagingFileEntry } from '@moelian/contracts/common';

import type { UploadJobCoreFields, UploadUnitCoreFields } from './types.ts';

export const UPLOAD_ENGINE_DB_NAME = 'moelian-upload-engine';
export const UPLOAD_ENGINE_DB_VERSION = 1;
const JOBS_STORE_NAME = 'jobs';
const NAMESPACE_INDEX_NAME = 'by-namespace';

export interface PersistedUploadUnitRecord extends UploadUnitCoreFields {
  readonly sealed: boolean;
  readonly opfsStaged: boolean;
  readonly files: ReadonlyArray<StagingFileEntry>;
  readonly uploadedFileNames: ReadonlyArray<string>;
}

export interface PersistedUploadJobRecord extends UploadJobCoreFields {
  readonly namespace: string;
  readonly units: ReadonlyArray<PersistedUploadUnitRecord>;
}

interface UploadEngineDbSchema extends DBSchema {
  jobs: {
    key: string;
    value: PersistedUploadJobRecord;
    indexes: {
      'by-namespace': string;
    };
  };
}

export interface UploadIdbDatabaseLike {
  readonly put: (
    storeName: typeof JOBS_STORE_NAME,
    value: PersistedUploadJobRecord,
  ) => Promise<unknown>;
  readonly get: (
    storeName: typeof JOBS_STORE_NAME,
    key: string,
  ) => Promise<PersistedUploadJobRecord | undefined>;
  readonly getAllFromIndex: (
    storeName: typeof JOBS_STORE_NAME,
    indexName: typeof NAMESPACE_INDEX_NAME,
    query: string,
  ) => Promise<Array<PersistedUploadJobRecord>>;
  readonly delete: (storeName: typeof JOBS_STORE_NAME, key: string) => Promise<void>;
  readonly transaction: (
    storeName: typeof JOBS_STORE_NAME,
    mode: 'readwrite',
  ) => {
    readonly store: { readonly delete: (key: string) => Promise<void> };
    readonly done: Promise<void>;
  };
  readonly close: () => void;
}

export interface UploadIdbStore {
  readonly putJob: (record: PersistedUploadJobRecord) => Promise<void>;
  readonly getJob: (jobId: string) => Promise<PersistedUploadJobRecord | undefined>;
  readonly listJobsByNamespace: (
    namespace: string,
  ) => Promise<ReadonlyArray<PersistedUploadJobRecord>>;
  readonly deleteJob: (jobId: string) => Promise<void>;
  readonly clearNamespace: (namespace: string) => Promise<void>;
  readonly close: () => Promise<void>;
}

export interface CreateUploadIdbStoreOptions {
  readonly openDatabase?: () => Promise<UploadIdbDatabaseLike>;
}

export const createMemoryIdbStore = (): UploadIdbStore => {
  const records = new Map<string, PersistedUploadJobRecord>();

  return {
    putJob: async (record) => {
      records.set(record.jobId, structuredClone(record));
    },
    getJob: async (jobId) => {
      const record = records.get(jobId);
      return record !== undefined ? structuredClone(record) : undefined;
    },
    listJobsByNamespace: async (namespace) => {
      const matched: Array<PersistedUploadJobRecord> = [];
      for (const record of records.values()) {
        if (record.namespace === namespace) {
          matched.push(structuredClone(record));
        }
      }
      return matched;
    },
    deleteJob: async (jobId) => {
      records.delete(jobId);
    },
    clearNamespace: async (namespace) => {
      for (const [jobId, record] of records.entries()) {
        if (record.namespace === namespace) {
          records.delete(jobId);
        }
      }
    },
    close: async () => undefined,
  };
};

const wrapIdbDatabase = (db: IDBPDatabase<UploadEngineDbSchema>): UploadIdbDatabaseLike => ({
  put: (storeName, value) => db.put(storeName, value),
  get: (storeName, key) => db.get(storeName, key),
  getAllFromIndex: (storeName, indexName, query) => db.getAllFromIndex(storeName, indexName, query),
  delete: (storeName, key) => db.delete(storeName, key),
  transaction: (storeName, mode) => db.transaction(storeName, mode),
  close: () => {
    db.close();
  },
});

const openDefaultDatabase = async (): Promise<UploadIdbDatabaseLike> => {
  const db = await openDB<UploadEngineDbSchema>(UPLOAD_ENGINE_DB_NAME, UPLOAD_ENGINE_DB_VERSION, {
    upgrade: (database) => {
      if (!database.objectStoreNames.contains(JOBS_STORE_NAME)) {
        const store = database.createObjectStore(JOBS_STORE_NAME, { keyPath: 'jobId' });
        store.createIndex(NAMESPACE_INDEX_NAME, 'namespace', { unique: false });
      }
    },
  });
  return wrapIdbDatabase(db);
};

export const createUploadIdbStore = (options?: CreateUploadIdbStoreOptions): UploadIdbStore => {
  let dbPromise: Promise<UploadIdbDatabaseLike | null> | null = null;
  const fallbackStore = createMemoryIdbStore();

  const resolveDb = (): Promise<UploadIdbDatabaseLike | null> => {
    dbPromise ??= (async () => {
      if (options?.openDatabase === undefined && typeof globalThis.indexedDB === 'undefined') {
        return null;
      }
      try {
        return options?.openDatabase !== undefined
          ? await options.openDatabase()
          : await openDefaultDatabase();
      } catch {
        return null;
      }
    })();
    return dbPromise;
  };

  return {
    putJob: async (record) => {
      const db = await resolveDb();
      if (db === null) {
        await fallbackStore.putJob(record);
        return;
      }
      await db.put(JOBS_STORE_NAME, record);
    },
    getJob: async (jobId) => {
      const db = await resolveDb();
      if (db === null) {
        return fallbackStore.getJob(jobId);
      }
      return db.get(JOBS_STORE_NAME, jobId);
    },
    listJobsByNamespace: async (namespace) => {
      const db = await resolveDb();
      if (db === null) {
        return fallbackStore.listJobsByNamespace(namespace);
      }
      return db.getAllFromIndex(JOBS_STORE_NAME, NAMESPACE_INDEX_NAME, namespace);
    },
    deleteJob: async (jobId) => {
      const db = await resolveDb();
      if (db === null) {
        await fallbackStore.deleteJob(jobId);
        return;
      }
      await db.delete(JOBS_STORE_NAME, jobId);
    },
    clearNamespace: async (namespace) => {
      const db = await resolveDb();
      if (db === null) {
        await fallbackStore.clearNamespace(namespace);
        return;
      }
      const jobs = await db.getAllFromIndex(JOBS_STORE_NAME, NAMESPACE_INDEX_NAME, namespace);
      const tx = db.transaction(JOBS_STORE_NAME, 'readwrite');
      for (const job of jobs) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- 同一 IDB 写事务内顺序删除同命名空间记录
        await tx.store.delete(job.jobId);
      }
      await tx.done;
    },
    close: async () => {
      if (dbPromise === null) {
        return;
      }
      const db = await dbPromise;
      dbPromise = null;
      db?.close();
    },
  };
};
