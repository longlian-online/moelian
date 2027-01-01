import {
  ContentType,
  extractFileStem,
  NOVEL_INDEX_FILENAME,
  NOVEL_INDEX_MAX_BYTES,
  NOVEL_INDEX_TOO_LARGE_MESSAGE,
} from '@moelian/contracts/common';

import { normalizeStoragePrefix } from '../../core/key-layout.ts';
import { parseAndValidateNovelIndex } from '../../core/manifest.ts';
import type { NovelIndexValidationIssueCode } from '../../core/manifest.ts';
import type { ObjectStoragePort } from '../storage-port.ts';
import {
  assertNonNegativeInteger,
  isSafeFileName,
  mapNovelIndexFailure,
  reconcileDirectoryObjects,
} from './reconcile.ts';
import { VERIFY_CHAPTER_FAILURE_REASONS } from './types.ts';
import type {
  ExpectedStorageFile,
  VerifyChapterFailureReason,
  VerifyChapterObjectsInput,
  VerifyChapterObjectsResult,
} from './types.ts';

const OBJECT_MISMATCH_MESSAGE = '文件缺失或大小不符，请重试上传';
const NOVEL_INDEX_MISSING_MESSAGE = '小说索引缺失';
const VALID_CONTENT_TYPES: ReadonlySet<string> = new Set(Object.values(ContentType));

const CHAPTER_NOVEL_ISSUE_REASON_MAP = {
  INVALID_JSON: VERIFY_CHAPTER_FAILURE_REASONS.INVALID_NOVEL_INDEX_JSON,
  INVALID_SCHEMA: VERIFY_CHAPTER_FAILURE_REASONS.INVALID_NOVEL_INDEX_SCHEMA,
  INDEX_TOO_LARGE: VERIFY_CHAPTER_FAILURE_REASONS.NOVEL_INDEX_TOO_LARGE,
  MISSING_IMAGE_REF: VERIFY_CHAPTER_FAILURE_REASONS.MISSING_NOVEL_IMAGE_REF,
} as const satisfies Readonly<Record<NovelIndexValidationIssueCode, VerifyChapterFailureReason>>;

const assertValidContentType = (contentType: ContentType): void => {
  if (!VALID_CONTENT_TYPES.has(contentType)) {
    throw new RangeError(`不支持的内容类型: ${contentType}`);
  }
};

const assertValidExpectedFiles = (files: Array<ExpectedStorageFile>): void => {
  for (const file of files) {
    if (!isSafeFileName(file.name)) {
      throw new RangeError('待核验文件包含非法文件名');
    }
    assertNonNegativeInteger(file.size, 'file.size');
  }
};

export const verifyChapterStorageObjects = async (
  storage: ObjectStoragePort,
  input: VerifyChapterObjectsInput,
): Promise<VerifyChapterObjectsResult> => {
  const normalizedPrefix = normalizeStoragePrefix(input.prefix);
  assertValidContentType(input.contentType);

  if (input.files.length === 0) {
    return {
      ok: false,
      reason: VERIFY_CHAPTER_FAILURE_REASONS.EMPTY_MANIFEST,
      message: '待核验文件清单不能为空',
    };
  }

  assertValidExpectedFiles(input.files);

  const objects = await storage.listDirectoryObjects(normalizedPrefix);
  const reconciled = reconcileDirectoryObjects(normalizedPrefix, input.files, objects);

  if (reconciled.missingNames.length > 0) {
    return {
      ok: false,
      reason: VERIFY_CHAPTER_FAILURE_REASONS.MISSING_OBJECT,
      message: OBJECT_MISMATCH_MESSAGE,
      missingNames: reconciled.missingNames,
      mismatchedNames:
        reconciled.mismatchedNames.length > 0 ? reconciled.mismatchedNames : undefined,
    };
  }

  if (reconciled.mismatchedNames.length > 0) {
    return {
      ok: false,
      reason: VERIFY_CHAPTER_FAILURE_REASONS.SIZE_MISMATCH,
      message: OBJECT_MISMATCH_MESSAGE,
      mismatchedNames: reconciled.mismatchedNames,
    };
  }

  if (reconciled.hasCountMismatch) {
    return {
      ok: false,
      reason: VERIFY_CHAPTER_FAILURE_REASONS.OBJECT_COUNT_MISMATCH,
      message: '目录对象数量与清单不一致，请重试上传',
    };
  }

  if (input.contentType === ContentType.Manga) {
    return {
      ok: true,
      objects,
      totalBytes: reconciled.totalBytes,
      pageCount: input.files.length,
      wordCount: null,
    };
  }

  const indexFile = input.files.find((file) => file.name === NOVEL_INDEX_FILENAME);
  if (!indexFile) {
    return {
      ok: false,
      reason: VERIFY_CHAPTER_FAILURE_REASONS.MISSING_NOVEL_INDEX,
      message: NOVEL_INDEX_MISSING_MESSAGE,
    };
  }
  if (indexFile.size > NOVEL_INDEX_MAX_BYTES) {
    return {
      ok: false,
      reason: VERIFY_CHAPTER_FAILURE_REASONS.NOVEL_INDEX_TOO_LARGE,
      message: NOVEL_INDEX_TOO_LARGE_MESSAGE,
    };
  }

  const rawText = await storage.readTextObject(
    `${normalizedPrefix}${NOVEL_INDEX_FILENAME}`,
    NOVEL_INDEX_MAX_BYTES,
  );
  if (rawText === null) {
    return {
      ok: false,
      reason: VERIFY_CHAPTER_FAILURE_REASONS.MISSING_NOVEL_INDEX,
      message: NOVEL_INDEX_MISSING_MESSAGE,
    };
  }

  const imageStems = new Set(
    input.files
      .filter((file) => file.name !== NOVEL_INDEX_FILENAME)
      .map((file) => extractFileStem(file.name)),
  );
  const validated = parseAndValidateNovelIndex(rawText, imageStems);
  if (!validated.valid) {
    return mapNovelIndexFailure(validated, CHAPTER_NOVEL_ISSUE_REASON_MAP);
  }

  return {
    ok: true,
    objects,
    totalBytes: reconciled.totalBytes,
    pageCount: null,
    wordCount: validated.wordCount,
  };
};
