import { vi } from 'vitest';
import type { Mock } from 'vitest';

import type { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import type { UploadStorageOrchestrator } from '@moelian/upload-engine/server';

export type FakeStorage = {
  [K in keyof ObjectStorageService]: Mock<ObjectStorageService[K]>;
};

type FakeOrchestrator = {
  [K in keyof UploadStorageOrchestrator]: Mock<UploadStorageOrchestrator[K]>;
};

export const createFakeStorage = (overrides: Partial<FakeStorage> = {}): FakeStorage => ({
  getPresignedUploadUrl:
    overrides.getPresignedUploadUrl ??
    vi
      .fn<ObjectStorageService['getPresignedUploadUrl']>()
      .mockImplementation((key) => Promise.resolve(`https://cos.example.com/${key}?sign=put`)),
  getPresignedReadUrl:
    overrides.getPresignedReadUrl ??
    vi
      .fn<ObjectStorageService['getPresignedReadUrl']>()
      .mockImplementation((key) => Promise.resolve(`https://cos.example.com/${key}?sign=get`)),
  getPublicReadUrl:
    overrides.getPublicReadUrl ??
    vi.fn<ObjectStorageService['getPublicReadUrl']>((key) => `https://cdn.example.com/${key}`),
  headObject:
    overrides.headObject ?? vi.fn<ObjectStorageService['headObject']>().mockResolvedValue(null),
  putObject: overrides.putObject ?? vi.fn<ObjectStorageService['putObject']>().mockResolvedValue(),
  listDirectoryObjects:
    overrides.listDirectoryObjects ??
    vi.fn<ObjectStorageService['listDirectoryObjects']>().mockResolvedValue([]),
  readBytesObject:
    overrides.readBytesObject ??
    vi.fn<ObjectStorageService['readBytesObject']>().mockResolvedValue(null),
  readTextObject:
    overrides.readTextObject ??
    vi.fn<ObjectStorageService['readTextObject']>().mockResolvedValue(null),
  copyObject:
    overrides.copyObject ?? vi.fn<ObjectStorageService['copyObject']>().mockResolvedValue(),
  deleteObject:
    overrides.deleteObject ?? vi.fn<ObjectStorageService['deleteObject']>().mockResolvedValue(),
  deleteObjects:
    overrides.deleteObjects ?? vi.fn<ObjectStorageService['deleteObjects']>().mockResolvedValue(),
});

export const createInMemoryFakeStorage = (
  initialObjects?: Array<[string, Uint8Array]>,
): {
  storage: FakeStorage;
  objects: Map<string, Uint8Array>;
} => {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const objects = new Map<string, Uint8Array>(initialObjects);

  const storage = createFakeStorage({
    headObject: vi.fn<ObjectStorageService['headObject']>(async (key) => {
      const bytes = objects.get(key);
      return bytes ? { size: bytes.byteLength } : null;
    }),
    putObject: vi.fn<ObjectStorageService['putObject']>(async (key, body) => {
      const bytes = typeof body === 'string' ? encoder.encode(body) : new Uint8Array(body);
      objects.set(key, bytes);
    }),
    listDirectoryObjects: vi.fn<ObjectStorageService['listDirectoryObjects']>(async (prefix) =>
      [...objects.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, bytes]) => ({ key, size: bytes.byteLength }))
        .toSorted((a, b) => a.key.localeCompare(b.key)),
    ),
    readBytesObject: vi.fn<ObjectStorageService['readBytesObject']>(async (key, max) => {
      const bytes = objects.get(key);
      return bytes ? Buffer.from(bytes.subarray(0, max)) : null;
    }),
    readTextObject: vi.fn<ObjectStorageService['readTextObject']>(async (key) => {
      const bytes = objects.get(key);
      return bytes ? decoder.decode(bytes) : null;
    }),
    copyObject: vi.fn<ObjectStorageService['copyObject']>(async (sourceKey, destinationKey) => {
      const bytes = objects.get(sourceKey);
      if (!bytes) {
        throw new Error(`missing source ${sourceKey}`);
      }
      objects.set(destinationKey, new Uint8Array(bytes));
    }),
    deleteObject: vi.fn<ObjectStorageService['deleteObject']>(async (key) => {
      objects.delete(key);
    }),
    deleteObjects: vi.fn<ObjectStorageService['deleteObjects']>(async (keys) => {
      for (const key of keys) {
        objects.delete(key);
      }
    }),
  });

  return { storage, objects };
};

export const createFakeOrchestrator = (
  overrides: Partial<FakeOrchestrator> = {},
): FakeOrchestrator => ({
  verifyChapterObjects:
    overrides.verifyChapterObjects ?? vi.fn<UploadStorageOrchestrator['verifyChapterObjects']>(),
  promoteChapter: overrides.promoteChapter ?? vi.fn<UploadStorageOrchestrator['promoteChapter']>(),
  verifySingleAsset:
    overrides.verifySingleAsset ?? vi.fn<UploadStorageOrchestrator['verifySingleAsset']>(),
  writeNovelIndex:
    overrides.writeNovelIndex ?? vi.fn<UploadStorageOrchestrator['writeNovelIndex']>(),
  deletePrefix:
    overrides.deletePrefix ??
    vi.fn<UploadStorageOrchestrator['deletePrefix']>().mockResolvedValue(),
});
