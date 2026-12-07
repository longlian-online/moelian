import { vi } from 'vitest';
import type { Mock } from 'vitest';

import type { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import type { UploadStorageOrchestrator } from '@moelian/upload-engine/server';

export type FakeStorage = {
  readonly [K in keyof ObjectStorageService]: Mock<ObjectStorageService[K]>;
};

type FakeOrchestrator = {
  readonly [K in keyof UploadStorageOrchestrator]: Mock<UploadStorageOrchestrator[K]>;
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

export const createFakeOrchestrator = (
  overrides: Partial<FakeOrchestrator> = {},
): FakeOrchestrator => ({
  verifyStagingObjects:
    overrides.verifyStagingObjects ?? vi.fn<UploadStorageOrchestrator['verifyStagingObjects']>(),
  promoteChapter: overrides.promoteChapter ?? vi.fn<UploadStorageOrchestrator['promoteChapter']>(),
  verifySingleAsset:
    overrides.verifySingleAsset ?? vi.fn<UploadStorageOrchestrator['verifySingleAsset']>(),
  writeNovelIndex:
    overrides.writeNovelIndex ?? vi.fn<UploadStorageOrchestrator['writeNovelIndex']>(),
  deletePrefix:
    overrides.deletePrefix ??
    vi.fn<UploadStorageOrchestrator['deletePrefix']>().mockResolvedValue(),
});
