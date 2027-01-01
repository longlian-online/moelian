import type { NovelIndexBlock } from '@moelian/contracts/common';
import { NOVEL_INDEX_FILENAME } from '@moelian/contracts/common';

import { normalizeStorageKey, normalizeStoragePrefix } from '../../core/key-layout.ts';
import type { NovelIndexValidationIssueCode } from '../../core/manifest.ts';
import { validateNovelIndexBlocks } from '../../core/manifest.ts';
import { NOVEL_INDEX_CONTENT_TYPE } from '../../core/mime.ts';
import type { ObjectStoragePort } from '../storage-port.ts';
import { assertNonNegativeInteger, mapNovelIndexFailure } from './reconcile.ts';
import type {
  VerifySingleAssetResult,
  WriteNovelIndexFailureReason,
  WriteNovelIndexResult,
} from './types.ts';
import { VERIFY_SINGLE_ASSET_FAILURE_REASONS, WRITE_NOVEL_INDEX_FAILURE_REASONS } from './types.ts';

const TEXT_ENCODER = new TextEncoder();

const WRITE_NOVEL_ISSUE_REASON_MAP = {
  INVALID_JSON: WRITE_NOVEL_INDEX_FAILURE_REASONS.INVALID_SCHEMA,
  INVALID_SCHEMA: WRITE_NOVEL_INDEX_FAILURE_REASONS.INVALID_SCHEMA,
  INDEX_TOO_LARGE: WRITE_NOVEL_INDEX_FAILURE_REASONS.INDEX_TOO_LARGE,
  MISSING_IMAGE_REF: WRITE_NOVEL_INDEX_FAILURE_REASONS.MISSING_IMAGE_REF,
} as const satisfies Readonly<Record<NovelIndexValidationIssueCode, WriteNovelIndexFailureReason>>;

export const verifySingleAssetObject = async (
  storage: ObjectStoragePort,
  key: string,
  expectedSize: number,
): Promise<VerifySingleAssetResult> => {
  const normalizedKey = normalizeStorageKey(key);
  assertNonNegativeInteger(expectedSize, 'expectedSize');

  const head = await storage.headObject(normalizedKey);
  if (head === null) {
    return {
      ok: false,
      reason: VERIFY_SINGLE_ASSET_FAILURE_REASONS.MISSING,
      key: normalizedKey,
      expectedSize,
      actualSize: null,
    };
  }
  if (head.size !== expectedSize) {
    return {
      ok: false,
      reason: VERIFY_SINGLE_ASSET_FAILURE_REASONS.SIZE_MISMATCH,
      key: normalizedKey,
      expectedSize,
      actualSize: head.size,
    };
  }
  return {
    ok: true,
    key: normalizedKey,
    size: head.size,
    contentType: head.contentType,
    etag: head.etag,
  };
};

export const writeNovelIndexObject = async (
  storage: ObjectStoragePort,
  prefix: string,
  blocks: Array<NovelIndexBlock>,
  existingImageStems: Set<string>,
): Promise<WriteNovelIndexResult> => {
  const normalizedPrefix = normalizeStoragePrefix(prefix);
  const validated = validateNovelIndexBlocks(blocks, existingImageStems);
  if (!validated.valid) {
    return mapNovelIndexFailure(validated, WRITE_NOVEL_ISSUE_REASON_MAP);
  }

  const bytes = TEXT_ENCODER.encode(JSON.stringify(validated.blocks));
  const key = `${normalizedPrefix}${NOVEL_INDEX_FILENAME}`;
  await storage.putObject(key, bytes, NOVEL_INDEX_CONTENT_TYPE);
  return {
    ok: true,
    key,
    size: bytes.byteLength,
    wordCount: validated.wordCount,
  };
};

export const deleteStoragePrefix = async (
  storage: ObjectStoragePort,
  prefix: string,
  deleteBatchLimit: number,
): Promise<void> => {
  const normalizedPrefix = normalizeStoragePrefix(prefix);
  const objects = await storage.listDirectoryObjects(normalizedPrefix);
  if (objects.length === 0) {
    return;
  }
  for (let offset = 0; offset < objects.length; offset += deleteBatchLimit) {
    const batch = objects.slice(offset, offset + deleteBatchLimit).map((item) => item.key);
    // oxlint-disable-next-line eslint/no-await-in-loop -- 按对象存储单次批量上限分批顺序删除，中途失败立即中止
    await storage.deleteObjects(batch);
  }
};
