const OPFS_ROOT_DIR_NAME = 'moelian-upload';
const UNSAFE_OR_ESCAPE_CHAR_PATTERN = /[^A-Za-z0-9.-]/gu;

export interface OpfsWritableLike {
  readonly write: (data: Blob) => Promise<void>;
  readonly close: () => Promise<void>;
  readonly abort: () => Promise<void>;
}

export interface OpfsFileHandleLike {
  readonly createWritable: () => Promise<OpfsWritableLike>;
  readonly getFile: () => Promise<Blob>;
}

export interface OpfsDirectoryHandleLike {
  readonly getDirectoryHandle: (
    name: string,
    options?: FileSystemGetDirectoryOptions,
  ) => Promise<OpfsDirectoryHandleLike>;
  readonly getFileHandle: (
    name: string,
    options?: FileSystemGetFileOptions,
  ) => Promise<OpfsFileHandleLike>;
  readonly removeEntry: (name: string, options?: FileSystemRemoveOptions) => Promise<void>;
}

export interface UploadOpfsStore {
  readonly isAvailable: () => Promise<boolean>;
  readonly writeFile: (
    namespace: string,
    unitClientId: string,
    storageName: string,
    blob: Blob,
  ) => Promise<void>;
  readonly readFile: (
    namespace: string,
    unitClientId: string,
    storageName: string,
  ) => Promise<Blob | null>;
  readonly hasAllFiles: (
    namespace: string,
    unitClientId: string,
    storageNames: ReadonlyArray<string>,
  ) => Promise<boolean>;
  readonly deleteUnit: (namespace: string, unitClientId: string) => Promise<void>;
  readonly clearNamespace: (namespace: string) => Promise<void>;
}

export interface CreateMemoryOpfsStoreOptions {
  readonly available?: boolean;
}

export interface CreateUploadOpfsStoreOptions {
  readonly getRootDirectory?: () => Promise<OpfsDirectoryHandleLike>;
}

// 双向可逆编码非安全字符与下划线，确保非 ASCII 命名空间在 OPFS 目录下零碰撞。
const sanitizePathSegment = (raw: string, fallback: string): string => {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed === '.' || trimmed === '..') {
    return fallback;
  }
  return trimmed.replace(UNSAFE_OR_ESCAPE_CHAR_PATTERN, (char) => {
    if (char === '_') {
      return '__';
    }
    const codePoint = char.codePointAt(0);
    return codePoint !== undefined ? `_x${codePoint.toString(16)}_` : '_';
  });
};

const namespaceSegment = (namespace: string): string => sanitizePathSegment(namespace, 'default');
const unitSegment = (unitClientId: string): string => sanitizePathSegment(unitClientId, 'unit');
const fileSegment = (storageName: string): string => sanitizePathSegment(storageName, 'file');

const isNotFoundError = (error: unknown): boolean =>
  (typeof DOMException !== 'undefined' &&
    error instanceof DOMException &&
    error.name === 'NotFoundError') ||
  (error instanceof Error && error.name === 'NotFoundError') ||
  (typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'NotFoundError');

export const createMemoryOpfsStore = (options?: CreateMemoryOpfsStoreOptions): UploadOpfsStore => {
  const available = options?.available ?? false;
  const namespaces = new Map<string, Map<string, Map<string, Blob>>>();

  const getNamespaceBucket = (namespace: string): Map<string, Map<string, Blob>> => {
    const safeNs = namespaceSegment(namespace);
    let nsMap = namespaces.get(safeNs);
    if (nsMap === undefined) {
      nsMap = new Map();
      namespaces.set(safeNs, nsMap);
    }
    return nsMap;
  };

  return {
    isAvailable: async () => available,
    writeFile: async (namespace, unitClientId, storageName, blob) => {
      const nsMap = getNamespaceBucket(namespace);
      const safeUnit = unitSegment(unitClientId);
      let unitMap = nsMap.get(safeUnit);
      if (unitMap === undefined) {
        unitMap = new Map();
        nsMap.set(safeUnit, unitMap);
      }
      unitMap.set(fileSegment(storageName), blob);
    },
    readFile: async (namespace, unitClientId, storageName) =>
      namespaces
        .get(namespaceSegment(namespace))
        ?.get(unitSegment(unitClientId))
        ?.get(fileSegment(storageName)) ?? null,
    hasAllFiles: async (namespace, unitClientId, storageNames) => {
      const unitMap = namespaces.get(namespaceSegment(namespace))?.get(unitSegment(unitClientId));
      if (unitMap === undefined) {
        return storageNames.length === 0;
      }
      return storageNames.every((name) => unitMap.has(fileSegment(name)));
    },
    deleteUnit: async (namespace, unitClientId) => {
      namespaces.get(namespaceSegment(namespace))?.delete(unitSegment(unitClientId));
    },
    clearNamespace: async (namespace) => {
      namespaces.delete(namespaceSegment(namespace));
    },
  };
};

const getUnitDirectory = async (
  root: OpfsDirectoryHandleLike,
  namespace: string,
  unitClientId: string,
  create: boolean,
): Promise<OpfsDirectoryHandleLike | null> => {
  try {
    const nsDir = await root.getDirectoryHandle(namespaceSegment(namespace), { create });
    return await nsDir.getDirectoryHandle(unitSegment(unitClientId), { create });
  } catch (error: unknown) {
    if (!create && isNotFoundError(error)) {
      return null;
    }
    throw error;
  }
};

const getNavigatorStorage = (): Partial<StorageManager> | undefined => {
  if (typeof globalThis.navigator === 'undefined') {
    return undefined;
  }
  const nav: { readonly storage?: Partial<StorageManager> } = globalThis.navigator;
  return nav.storage;
};

export const hasBrowserOpfsApi = (): boolean =>
  typeof getNavigatorStorage()?.getDirectory === 'function';

export const createUploadOpfsStore = (options?: CreateUploadOpfsStoreOptions): UploadOpfsStore => {
  const fallbackStore = createMemoryOpfsStore({ available: false });
  let rootDirPromise: Promise<OpfsDirectoryHandleLike | null> | null = null;

  const resolveRootDir = (): Promise<OpfsDirectoryHandleLike | null> => {
    rootDirPromise ??= (async () => {
      try {
        let originRoot: OpfsDirectoryHandleLike;
        if (options?.getRootDirectory !== undefined) {
          originRoot = await options.getRootDirectory();
        } else {
          const storage = getNavigatorStorage();
          if (typeof storage?.getDirectory !== 'function') {
            return null;
          }
          originRoot = await storage.getDirectory();
        }
        return await originRoot.getDirectoryHandle(OPFS_ROOT_DIR_NAME, { create: true });
      } catch {
        return null;
      }
    })();
    return rootDirPromise;
  };

  return {
    isAvailable: async () => (await resolveRootDir()) !== null,
    writeFile: async (namespace, unitClientId, storageName, blob) => {
      const root = await resolveRootDir();
      if (root === null) {
        await fallbackStore.writeFile(namespace, unitClientId, storageName, blob);
        return;
      }
      const unitDir = await getUnitDirectory(root, namespace, unitClientId, true);
      if (unitDir === null) {
        throw new Error('无法创建 OPFS 暂存目录');
      }
      const fileHandle = await unitDir.getFileHandle(fileSegment(storageName), { create: true });
      const writable = await fileHandle.createWritable();
      try {
        await writable.write(blob);
        await writable.close();
      } catch (error: unknown) {
        await writable.abort().catch(() => undefined);
        throw error;
      }
    },
    readFile: async (namespace, unitClientId, storageName) => {
      const root = await resolveRootDir();
      if (root === null) {
        return fallbackStore.readFile(namespace, unitClientId, storageName);
      }
      const unitDir = await getUnitDirectory(root, namespace, unitClientId, false);
      if (unitDir === null) {
        return null;
      }
      try {
        const fileHandle = await unitDir.getFileHandle(fileSegment(storageName), { create: false });
        return await fileHandle.getFile();
      } catch (error: unknown) {
        if (isNotFoundError(error)) {
          return null;
        }
        throw error;
      }
    },
    hasAllFiles: async (namespace, unitClientId, storageNames) => {
      if (storageNames.length === 0) {
        return true;
      }
      const root = await resolveRootDir();
      if (root === null) {
        return fallbackStore.hasAllFiles(namespace, unitClientId, storageNames);
      }
      const unitDir = await getUnitDirectory(root, namespace, unitClientId, false);
      if (unitDir === null) {
        return false;
      }
      for (const name of storageNames) {
        try {
          // oxlint-disable-next-line eslint/no-await-in-loop -- 任一缺失即提前短路返回 false
          await unitDir.getFileHandle(fileSegment(name), { create: false });
        } catch (error: unknown) {
          if (isNotFoundError(error)) {
            return false;
          }
          throw error;
        }
      }
      return true;
    },
    deleteUnit: async (namespace, unitClientId) => {
      const root = await resolveRootDir();
      if (root === null) {
        await fallbackStore.deleteUnit(namespace, unitClientId);
        return;
      }
      try {
        const nsDir = await root.getDirectoryHandle(namespaceSegment(namespace), { create: false });
        await nsDir.removeEntry(unitSegment(unitClientId), { recursive: true });
      } catch (error: unknown) {
        if (!isNotFoundError(error)) {
          throw error;
        }
      }
    },
    clearNamespace: async (namespace) => {
      const root = await resolveRootDir();
      if (root === null) {
        await fallbackStore.clearNamespace(namespace);
        return;
      }
      try {
        await root.removeEntry(namespaceSegment(namespace), { recursive: true });
      } catch (error: unknown) {
        if (!isNotFoundError(error)) {
          throw error;
        }
      }
    },
  };
};
