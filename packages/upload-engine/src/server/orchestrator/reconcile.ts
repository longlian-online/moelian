import type {
  NovelIndexValidationIssueCode,
  NovelIndexValidationResult,
} from '../../core/manifest.ts';
import type { StorageDirectoryObject } from '../storage-port.ts';
import type { ExpectedStorageFile } from './types.ts';

export type NovelIndexValidationFailure = Extract<NovelIndexValidationResult, { valid: false }>;

export interface DirectoryReconciliation {
  totalBytes: number;
  missingNames: Array<string>;
  mismatchedNames: Array<string>;
  extraKeys: Array<string>;
  hasCountMismatch: boolean;
}

export const assertPositiveInteger = (value: number, label: string): void => {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${label}必须为正整数`);
  }
};

export const assertNonNegativeInteger = (value: number, label: string): void => {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label}必须为非负整数`);
  }
};

export const isSafeFileName = (name: string): boolean =>
  name.length > 0 &&
  name !== '.' &&
  name !== '..' &&
  !name.includes('/') &&
  !name.includes('\\') &&
  !name.includes('\0');

export const mapNovelIndexFailure = <TReason extends string>(
  failure: NovelIndexValidationFailure,
  reasonMap: Readonly<Record<NovelIndexValidationIssueCode, TReason>>,
): {
  ok: false;
  reason: TReason;
  message: string;
  missingImageRefs?: Array<string>;
} => ({
  ok: false,
  reason: reasonMap[failure.code],
  message: failure.message,
  missingImageRefs: failure.code === 'MISSING_IMAGE_REF' ? failure.missingImageStems : undefined,
});

export const reconcileDirectoryObjects = (
  normalizedPrefix: string,
  expectedFiles: Array<ExpectedStorageFile>,
  actualObjects: Array<StorageDirectoryObject>,
): DirectoryReconciliation => {
  const objectSizes = new Map(actualObjects.map((object) => [object.key, object.size]));
  const expectedKeys = new Set<string>();
  const missingNames: Array<string> = [];
  const mismatchedNames: Array<string> = [];
  let totalBytes = 0;

  for (const file of expectedFiles) {
    const key = `${normalizedPrefix}${file.name}`;
    expectedKeys.add(key);
    totalBytes += file.size;
    const actualSize = objectSizes.get(key);
    if (actualSize === undefined) {
      missingNames.push(file.name);
    } else if (actualSize !== file.size) {
      mismatchedNames.push(file.name);
    }
  }

  const extraKeys = actualObjects
    .filter((object) => !expectedKeys.has(object.key))
    .map((object) => object.key);
  const hasCountMismatch =
    actualObjects.length !== expectedFiles.length ||
    expectedKeys.size !== expectedFiles.length ||
    extraKeys.length > 0;

  return {
    totalBytes,
    missingNames,
    mismatchedNames,
    extraKeys,
    hasCountMismatch,
  };
};
