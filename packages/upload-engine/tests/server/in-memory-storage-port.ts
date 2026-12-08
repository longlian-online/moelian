import { createHash } from 'node:crypto';

import { DEFAULT_PRESIGNED_EXPIRES_SECONDS } from '../../src/server/index.ts';
import type {
  ObjectStoragePort,
  StorageDirectoryObject,
  StorageObjectHead,
  StoragePutBody,
} from '../../src/server/index.ts';

interface StoredEntry {
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly etag: string;
}

export interface InMemoryStorageHooks {
  onListDirectoryObjects?: (prefix: string) => Promise<void> | void;
  onCopyObject?: (
    sourceKey: string,
    destinationKey: string,
    attempt: number,
  ) => Promise<void> | void;
  onAfterCopyObject?: (
    sourceKey: string,
    destinationKey: string,
    store: InMemoryStoragePort,
  ) => Promise<void> | void;
  onPutObject?: (key: string, body: StoragePutBody, contentType: string) => Promise<void> | void;
  onDeleteObjects?: (keys: ReadonlyArray<string>, callIndex: number) => Promise<void> | void;
}

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

const toBytes = (body: StoragePutBody): Uint8Array =>
  typeof body === 'string' ? TEXT_ENCODER.encode(body) : new Uint8Array(body);

const computeEtag = (bytes: Uint8Array): string =>
  `"${createHash('md5').update(bytes).digest('hex')}"`;

const normalizeKey = (rawKey: string): string =>
  rawKey.startsWith('/') ? rawKey.slice(1) : rawKey;

const normalizePrefix = (rawPrefix: string): string => {
  const withoutLeading = rawPrefix.startsWith('/') ? rawPrefix.slice(1) : rawPrefix;
  return withoutLeading.endsWith('/') ? withoutLeading : `${withoutLeading}/`;
};

export class InMemoryStoragePort implements ObjectStoragePort {
  private readonly entries = new Map<string, StoredEntry>();
  private readonly copyAttempts = new Map<string, number>();

  readonly listCalls: Array<string> = [];
  readonly copyCalls: Array<{ readonly sourceKey: string; readonly destinationKey: string }> = [];
  readonly putCalls: Array<{
    readonly key: string;
    readonly contentType: string;
    readonly size: number;
  }> = [];
  readonly deleteBatchCalls: Array<ReadonlyArray<string>> = [];

  hooks: InMemoryStorageHooks = {};

  seed(key: string, body: StoragePutBody, contentType = 'application/octet-stream'): void {
    const normalized = normalizeKey(key);
    const bytes = toBytes(body);
    this.entries.set(normalized, {
      bytes,
      contentType,
      etag: computeEtag(bytes),
    });
  }

  has(key: string): boolean {
    return this.entries.has(normalizeKey(key));
  }

  getBytes(key: string): Uint8Array | undefined {
    return this.entries.get(normalizeKey(key))?.bytes;
  }

  getText(key: string): string | undefined {
    const bytes = this.getBytes(key);
    return bytes ? TEXT_DECODER.decode(bytes) : undefined;
  }

  getPresignedUploadUrl(
    key: string,
    expiresInSeconds: number = DEFAULT_PRESIGNED_EXPIRES_SECONDS,
  ): Promise<string> {
    return Promise.resolve(
      `https://memory-storage.local/put/${normalizeKey(key)}?expires=${expiresInSeconds}`,
    );
  }

  getPresignedReadUrl(
    key: string,
    expiresInSeconds: number = DEFAULT_PRESIGNED_EXPIRES_SECONDS,
  ): Promise<string> {
    return Promise.resolve(
      `https://memory-storage.local/get/${normalizeKey(key)}?expires=${expiresInSeconds}`,
    );
  }

  getPublicReadUrl(key: string): string {
    return `https://memory-storage.local/public/${normalizeKey(key)}`;
  }

  headObject(key: string): Promise<StorageObjectHead | null> {
    const entry = this.entries.get(normalizeKey(key));
    if (!entry) {
      return Promise.resolve(null);
    }
    return Promise.resolve({
      size: entry.bytes.byteLength,
      contentType: entry.contentType,
      etag: entry.etag,
    });
  }

  async putObject(key: string, body: StoragePutBody, contentType: string): Promise<void> {
    const normalized = normalizeKey(key);
    await this.hooks.onPutObject?.(normalized, body, contentType);
    const bytes = toBytes(body);
    this.putCalls.push({ key: normalized, contentType, size: bytes.byteLength });
    this.entries.set(normalized, {
      bytes,
      contentType,
      etag: computeEtag(bytes),
    });
  }

  async listDirectoryObjects(prefix: string): Promise<Array<StorageDirectoryObject>> {
    const normalized = normalizePrefix(prefix);
    this.listCalls.push(normalized);
    await this.hooks.onListDirectoryObjects?.(normalized);
    const result: Array<StorageDirectoryObject> = [];
    for (const [key, entry] of this.entries.entries()) {
      if (key.startsWith(normalized)) {
        result.push({ key, size: entry.bytes.byteLength });
      }
    }
    return result.toSorted((left, right) => left.key.localeCompare(right.key));
  }

  readTextObject(key: string, maxBytes: number): Promise<string | null> {
    const entry = this.entries.get(normalizeKey(key));
    if (!entry) {
      return Promise.resolve(null);
    }
    const slice = entry.bytes.subarray(0, Math.max(0, maxBytes));
    return Promise.resolve(TEXT_DECODER.decode(slice));
  }

  async copyObject(sourceKey: string, destinationKey: string): Promise<void> {
    const normalizedSource = normalizeKey(sourceKey);
    const normalizedDest = normalizeKey(destinationKey);
    const attemptKey = `${normalizedSource}->${normalizedDest}`;
    const attempt = (this.copyAttempts.get(attemptKey) ?? 0) + 1;
    this.copyAttempts.set(attemptKey, attempt);
    this.copyCalls.push({ sourceKey: normalizedSource, destinationKey: normalizedDest });

    await this.hooks.onCopyObject?.(normalizedSource, normalizedDest, attempt);

    const source = this.entries.get(normalizedSource);
    if (!source) {
      throw new Error(`NoSuchKey: ${normalizedSource}`);
    }
    this.entries.set(normalizedDest, {
      bytes: new Uint8Array(source.bytes),
      contentType: source.contentType,
      etag: source.etag,
    });

    await this.hooks.onAfterCopyObject?.(normalizedSource, normalizedDest, this);
  }

  deleteObject(key: string): Promise<void> {
    this.entries.delete(normalizeKey(key));
    return Promise.resolve();
  }

  async deleteObjects(keys: ReadonlyArray<string>): Promise<void> {
    const callIndex = this.deleteBatchCalls.length + 1;
    this.deleteBatchCalls.push([...keys]);
    await this.hooks.onDeleteObjects?.(keys, callIndex);
    for (const key of keys) {
      this.entries.delete(normalizeKey(key));
    }
  }
}
