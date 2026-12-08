import {
  ContentType,
  countNovelWords,
  NOVEL_INDEX_FILENAME,
  NovelIndexSchema,
  StagingUnitStatus,
  UPLOAD_LIMITS,
} from '@moelian/contracts/common';
import type { StagingFileEntry } from '@moelian/contracts/common';

import type {
  CommitAppendStagingFilesInput,
  CommitAppendStagingFilesOutput,
  CreateAssetResourceInput,
  CreateAssetResourceOutput,
  CreateStagingUnitInput,
  CreateStagingUnitOutput,
  DiscardStagingUnitOutput,
  GetStagingUnitOutput,
  PresignAppendStagingFilesInput,
  PresignAppendStagingFilesOutput,
  PromoteStagingUnitInput,
  PromoteStagingUnitOutput,
  PutObjectInput,
  SealStagingUnitOutput,
  StagingUnitUploadFileSlot,
  UploadTransport,
  VerifyAssetResourceOutput,
} from '../../src/client/transport.ts';
import { createAbortError, XhrUploadError } from '../../src/client/xhr-put.ts';

const PRESIGNED_TTL_MS = 300_000;

interface StoredStagingUnit {
  readonly id: string;
  readonly requestId: string;
  readonly input: CreateStagingUnitInput;
  files: Array<StagingFileEntry>;
  status: StagingUnitStatus;
  version: number;
  readonly expiresAt: string;
  readonly objects: Map<string, Uint8Array>;
  pageCount: number | null;
  wordCount: number | null;
}

interface StoredAssetResource {
  readonly id: number;
  readonly input: CreateAssetResourceInput;
  readonly key: string;
  bytes: Uint8Array | null;
  verified: boolean;
}

interface SignedTokenMeta {
  readonly kind: 'staging' | 'staging-append' | 'asset';
  readonly unitId?: string;
  readonly storageName?: string;
  readonly resourceId?: number;
  readonly issuedAt: number;
}

interface PutHookContext {
  readonly kind: 'staging' | 'staging-append' | 'asset';
  readonly unitId?: string;
  readonly storageName?: string;
  readonly resourceId?: number;
  readonly attempt: number;
  readonly url: string;
  readonly blob: Blob;
  readonly signal?: AbortSignal;
}

export interface InMemoryTransportOptions {
  readonly now?: () => number;
  readonly onBeforePut?: (ctx: PutHookContext) => Promise<void> | void;
  readonly onAfterPut?: (ctx: PutHookContext) => Promise<void> | void;
  readonly onBeforeCreateStagingUnit?: (input: CreateStagingUnitInput) => Promise<void> | void;
  readonly onBeforeSeal?: (unitId: string) => Promise<void> | void;
  readonly onBeforePromote?: (
    unitId: string,
    input: PromoteStagingUnitInput,
    signal?: AbortSignal,
  ) => Promise<void> | void;
}

interface PromoteCallRecord {
  readonly unitId: string;
  readonly input: PromoteStagingUnitInput;
  readonly chapterId: number;
}

export interface InMemoryUploadTransport extends UploadTransport {
  readonly getUnit: (unitId: string) => StoredStagingUnit | undefined;
  readonly getAllUnits: () => ReadonlyArray<StoredStagingUnit>;
  readonly getDiscardedUnitIds: () => ReadonlyArray<string>;
  readonly getPromoteCalls: () => ReadonlyArray<PromoteCallRecord>;
  readonly getStagingUnitCallCount: (unitId?: string) => number;
  readonly getPutCallCount: (unitId?: string, storageName?: string) => number;
  readonly getTotalNetworkCalls: () => number;
  readonly setPutInterceptor: (
    hook: ((ctx: PutHookContext) => Promise<void> | void) | undefined,
  ) => void;
  readonly setAfterPutHook: (
    hook: ((ctx: PutHookContext) => Promise<void> | void) | undefined,
  ) => void;
  readonly setSealInterceptor: (
    hook: ((unitId: string) => Promise<void> | void) | undefined,
  ) => void;
  readonly setPromoteInterceptor: (
    hook:
      | ((
          unitId: string,
          input: PromoteStagingUnitInput,
          signal?: AbortSignal,
        ) => Promise<void> | void)
      | undefined,
  ) => void;
}

class InMemoryDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'InMemoryDomainError';
    this.code = code;
    this.status = status;
  }
}

export const createInMemoryTransport = (
  options: InMemoryTransportOptions = {},
): InMemoryUploadTransport => {
  const now = options.now ?? (() => Date.now());
  let beforePutHook = options.onBeforePut;
  let afterPutHook = options.onAfterPut;
  let beforeSealHook = options.onBeforeSeal;
  let beforePromoteHook = options.onBeforePromote;

  const unitsById = new Map<string, StoredStagingUnit>();
  const unitIdByRequestId = new Map<string, string>();
  const assetsById = new Map<number, StoredAssetResource>();
  const signedUrls = new Map<string, SignedTokenMeta>();
  const discardedUnitIds: Array<string> = [];
  const promoteCalls: Array<PromoteCallRecord> = [];
  const getCallsByUnit = new Map<string, number>();
  const putCountsByKey = new Map<string, number>();
  const putAttemptsByKey = new Map<string, number>();

  let unitSeq = 0;
  let chapterSeq = 100;
  let assetSeq = 1;
  let appendSeq = 0;
  let tokenSeq = 0;
  let totalNetworkCalls = 0;

  const issueStagingUrl = (
    unitId: string,
    storageName: string,
    kind: 'staging' | 'staging-append' = 'staging',
  ): string => {
    tokenSeq += 1;
    const url = `https://inmemory-cos.test/staging/${unitId}/${storageName}?tok=${tokenSeq}`;
    signedUrls.set(url, {
      kind,
      unitId,
      storageName,
      issuedAt: now(),
    });
    return url;
  };

  const issueAssetUrl = (resourceId: number, key: string): string => {
    tokenSeq += 1;
    const url = `https://inmemory-cos.test/${key}?tok=${tokenSeq}`;
    signedUrls.set(url, {
      kind: 'asset',
      resourceId,
      issuedAt: now(),
    });
    return url;
  };

  const buildUploadSlots = (unit: StoredStagingUnit): ReadonlyArray<StagingUnitUploadFileSlot> =>
    unit.files.map((file: StagingFileEntry) => {
      const uploaded = unit.objects.has(file.storageName);
      return {
        fileId: file.fileId,
        storageName: file.storageName,
        size: file.size,
        uploaded,
        url:
          unit.status === StagingUnitStatus.Uploading && !uploaded
            ? issueStagingUrl(unit.id, file.storageName)
            : null,
      };
    });

  const createStagingUnit = async (
    input: CreateStagingUnitInput,
    signal?: AbortSignal,
  ): Promise<CreateStagingUnitOutput> => {
    totalNetworkCalls += 1;
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    await options.onBeforeCreateStagingUnit?.(input);

    const existingId = unitIdByRequestId.get(input.requestId);
    if (existingId !== undefined) {
      const existing = unitsById.get(existingId);
      if (existing !== undefined) {
        return {
          id: existing.id,
          status: existing.status,
          version: existing.version,
          expiresAt: existing.expiresAt,
          files: buildUploadSlots(existing),
        };
      }
    }

    unitSeq += 1;
    const id = `unit-${unitSeq}`;
    const stored: StoredStagingUnit = {
      id,
      requestId: input.requestId,
      input,
      files: [...input.files],
      status: StagingUnitStatus.Uploading,
      version: 1,
      expiresAt: new Date(now() + UPLOAD_LIMITS.STAGING_UPLOADING_TTL_MS).toISOString(),
      objects: new Map(),
      pageCount: null,
      wordCount: null,
    };
    unitsById.set(id, stored);
    unitIdByRequestId.set(input.requestId, id);

    return {
      id: stored.id,
      status: stored.status,
      version: stored.version,
      expiresAt: stored.expiresAt,
      files: buildUploadSlots(stored),
    };
  };

  const getStagingUnit = async (
    unitId: string,
    signal?: AbortSignal,
  ): Promise<GetStagingUnitOutput> => {
    totalNetworkCalls += 1;
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    getCallsByUnit.set(unitId, (getCallsByUnit.get(unitId) ?? 0) + 1);
    const stored = unitsById.get(unitId);
    if (stored === undefined) {
      throw new InMemoryDomainError('NOT_FOUND', `暂存单元 ${unitId} 不存在`, 404);
    }
    return {
      id: stored.id,
      status: stored.status,
      version: stored.version,
      expiresAt: stored.expiresAt,
      files: buildUploadSlots(stored),
    };
  };

  const putObject = async (input: PutObjectInput): Promise<void> => {
    totalNetworkCalls += 1;
    if (input.signal?.aborted) {
      throw createAbortError(input.signal);
    }
    const meta = signedUrls.get(input.url);
    if (meta === undefined) {
      throw new XhrUploadError('无效预签名地址', { kind: 'http', status: 403 });
    }
    if (now() - meta.issuedAt > PRESIGNED_TTL_MS) {
      throw new XhrUploadError('预签名 URL 已过期', { kind: 'http', status: 410 });
    }

    const countKey =
      meta.kind === 'staging' || meta.kind === 'staging-append'
        ? `${meta.unitId ?? ''}:${meta.storageName ?? ''}`
        : `asset:${meta.resourceId ?? 0}`;
    const attempt = (putAttemptsByKey.get(countKey) ?? 0) + 1;
    putAttemptsByKey.set(countKey, attempt);

    const hookCtx: PutHookContext = {
      kind: meta.kind,
      unitId: meta.unitId,
      storageName: meta.storageName,
      resourceId: meta.resourceId,
      attempt,
      url: input.url,
      blob: input.blob,
      signal: input.signal,
    };

    await beforePutHook?.(hookCtx);

    if (input.signal?.aborted) {
      throw createAbortError(input.signal);
    }

    const total = input.blob.size;
    input.onProgress?.({ loaded: Math.floor(total / 2), total });
    input.onProgress?.({ loaded: Math.floor((total * 99) / 100), total });

    const bytes = new Uint8Array(await input.blob.arrayBuffer());
    if (meta.kind === 'staging' && meta.unitId !== undefined && meta.storageName !== undefined) {
      const stored = unitsById.get(meta.unitId);
      if (stored?.status !== StagingUnitStatus.Uploading) {
        throw new InMemoryDomainError('STAGING_UNIT_EXPIRED', '暂存单元已不可写', 410);
      }
      stored.objects.set(meta.storageName, bytes);
    } else if (
      meta.kind === 'staging-append' &&
      meta.unitId !== undefined &&
      meta.storageName !== undefined
    ) {
      const stored = unitsById.get(meta.unitId);
      if (stored?.status !== StagingUnitStatus.Ready) {
        throw new InMemoryDomainError('STAGING_UNIT_EXPIRED', '暂存单元已不可补页', 410);
      }
      stored.objects.set(meta.storageName, bytes);
    } else if (meta.kind === 'asset' && meta.resourceId !== undefined) {
      const asset = assetsById.get(meta.resourceId);
      if (asset === undefined) {
        throw new InMemoryDomainError('NOT_FOUND', '单图资源不存在', 404);
      }
      asset.bytes = bytes;
    }

    putCountsByKey.set(countKey, (putCountsByKey.get(countKey) ?? 0) + 1);
    await afterPutHook?.(hookCtx);
  };

  const sealStagingUnit = async (
    unitId: string,
    signal?: AbortSignal,
  ): Promise<SealStagingUnitOutput> => {
    totalNetworkCalls += 1;
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    await beforeSealHook?.(unitId);

    const stored = unitsById.get(unitId);
    if (stored === undefined) {
      throw new InMemoryDomainError('NOT_FOUND', `暂存单元 ${unitId} 不存在`, 404);
    }
    if (stored.status !== StagingUnitStatus.Uploading) {
      throw new InMemoryDomainError('UPLOAD_STATE_CONFLICT', '暂存单元状态不允许封口', 409);
    }

    for (const file of stored.input.files) {
      const obj = stored.objects.get(file.storageName);
      if (obj === undefined || obj.byteLength !== file.size) {
        throw new InMemoryDomainError(
          'UPLOAD_PRODUCT_INVALID',
          `文件 ${file.storageName} 缺失或大小不符`,
          400,
        );
      }
    }

    if (stored.input.contentType === ContentType.Manga) {
      stored.pageCount = stored.input.files.length;
      stored.wordCount = null;
    } else {
      const indexBytes = stored.objects.get(NOVEL_INDEX_FILENAME);
      if (indexBytes === undefined) {
        throw new InMemoryDomainError('UPLOAD_PRODUCT_INVALID', '缺少小说 index.json', 400);
      }
      const parsedBlocks = NovelIndexSchema.parse(JSON.parse(new TextDecoder().decode(indexBytes)));
      stored.pageCount = null;
      stored.wordCount = countNovelWords(parsedBlocks);
    }

    stored.status = StagingUnitStatus.Ready;
    stored.version += 1;
    return {
      id: stored.id,
      status: stored.status,
      version: stored.version,
      expiresAt: new Date(now() + UPLOAD_LIMITS.STAGING_READY_TTL_MS).toISOString(),
      pageCount: stored.pageCount,
      wordCount: stored.wordCount,
    };
  };

  const promoteStagingUnit = async (
    unitId: string,
    input: PromoteStagingUnitInput,
    signal?: AbortSignal,
  ): Promise<PromoteStagingUnitOutput> => {
    totalNetworkCalls += 1;
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    await beforePromoteHook?.(unitId, input, signal);
    if (signal?.aborted) {
      throw createAbortError(signal);
    }

    const stored = unitsById.get(unitId);
    if (stored === undefined) {
      throw new InMemoryDomainError('NOT_FOUND', `暂存单元 ${unitId} 不存在`, 404);
    }
    if (stored.status !== StagingUnitStatus.Ready || stored.version !== input.version) {
      throw new InMemoryDomainError('UPLOAD_STATE_CONFLICT', '乐观锁版本冲突或状态不可转正', 409);
    }

    stored.status = StagingUnitStatus.Promoted;
    stored.version += 1;
    chapterSeq += 1;
    const chapterId = input.targetChapterId ?? chapterSeq;
    promoteCalls.push({ unitId, input, chapterId });

    return {
      unitId: stored.id,
      chapterId,
      pageCount: stored.pageCount,
      wordCount: stored.wordCount,
      published: input.autoPublish === true,
      workPublished: input.publishWork === true,
    };
  };

  const discardStagingUnit = async (
    unitId: string,
    signal?: AbortSignal,
  ): Promise<DiscardStagingUnitOutput> => {
    totalNetworkCalls += 1;
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    const stored = unitsById.get(unitId);
    if (stored !== undefined) {
      stored.status = StagingUnitStatus.Discarded;
      stored.version += 1;
    }
    discardedUnitIds.push(unitId);
    return { id: unitId, discarded: true };
  };

  const presignAppendStagingFiles = async (
    unitId: string,
    input: PresignAppendStagingFilesInput,
    signal?: AbortSignal,
  ): Promise<PresignAppendStagingFilesOutput> => {
    totalNetworkCalls += 1;
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    const stored = unitsById.get(unitId);
    if (stored === undefined) {
      throw new InMemoryDomainError('NOT_FOUND', `暂存单元 ${unitId} 不存在`, 404);
    }
    if (stored.input.contentType !== ContentType.Manga) {
      throw new InMemoryDomainError('BAD_REQUEST', '仅漫画暂存单元支持原地补页', 400);
    }
    if (stored.status !== StagingUnitStatus.Ready || stored.version !== input.version) {
      throw new InMemoryDomainError('UPLOAD_STATE_CONFLICT', '乐观锁版本冲突或状态不可补页', 409);
    }
    if (stored.files.length + input.files.length > UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER) {
      throw new InMemoryDomainError('BAD_REQUEST', '补页后单章文件数超过上限', 400);
    }

    return {
      id: stored.id,
      version: stored.version,
      files: input.files.map((item) => {
        appendSeq += 1;
        const fileId = `append_${appendSeq}`;
        const storageName = `${fileId}.${item.ext}`;
        return {
          fileId,
          storageName,
          size: item.size,
          uploaded: false,
          url: issueStagingUrl(stored.id, storageName, 'staging-append'),
        };
      }),
    };
  };

  const commitAppendStagingFiles = async (
    unitId: string,
    input: CommitAppendStagingFilesInput,
    signal?: AbortSignal,
  ): Promise<CommitAppendStagingFilesOutput> => {
    totalNetworkCalls += 1;
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    const stored = unitsById.get(unitId);
    if (stored === undefined) {
      throw new InMemoryDomainError('NOT_FOUND', `暂存单元 ${unitId} 不存在`, 404);
    }
    if (stored.input.contentType !== ContentType.Manga) {
      throw new InMemoryDomainError('BAD_REQUEST', '仅漫画暂存单元支持原地补页', 400);
    }
    if (stored.status !== StagingUnitStatus.Ready || stored.version !== input.version) {
      throw new InMemoryDomainError('UPLOAD_STATE_CONFLICT', '乐观锁版本冲突或状态不可补页', 409);
    }
    for (const file of input.files) {
      const obj = stored.objects.get(file.storageName);
      if (obj === undefined || obj.byteLength !== file.size) {
        throw new InMemoryDomainError(
          'UPLOAD_PRODUCT_INVALID',
          '部分补页图片未上传或大小不符',
          400,
        );
      }
    }
    stored.files.push(...input.files);
    stored.pageCount = stored.files.filter((file) => file.kept).length;
    stored.version += 1;
    return {
      id: stored.id,
      status: stored.status,
      version: stored.version,
      pageCount: stored.pageCount,
      appendedFiles: [...input.files],
      updatedAt: new Date(now()).toISOString(),
    };
  };

  const createAssetResource = async (
    input: CreateAssetResourceInput,
    signal?: AbortSignal,
  ): Promise<CreateAssetResourceOutput> => {
    totalNetworkCalls += 1;
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    const id = assetSeq;
    assetSeq += 1;
    const key = `${input.type}/asset-${id}.${input.ext}`;
    assetsById.set(id, {
      id,
      input,
      key,
      bytes: null,
      verified: false,
    });
    return {
      id,
      url: issueAssetUrl(id, key),
    };
  };

  const verifyAssetResource = async (
    resourceId: number,
    signal?: AbortSignal,
  ): Promise<VerifyAssetResourceOutput> => {
    totalNetworkCalls += 1;
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    const asset = assetsById.get(resourceId);
    if (asset === undefined) {
      throw new InMemoryDomainError('NOT_FOUND', '单图资源不存在', 404);
    }
    if (asset.bytes === null || asset.bytes.byteLength !== asset.input.size) {
      throw new InMemoryDomainError('RESOURCE_NOT_UPLOADED', '单图资源未上传或大小不符', 400);
    }
    asset.verified = true;
    return {
      id: asset.id,
      url: `https://cdn.example.com/${asset.key}`,
      verified: true,
    };
  };

  return {
    createStagingUnit,
    getStagingUnit,
    sealStagingUnit,
    promoteStagingUnit,
    discardStagingUnit,
    presignAppendStagingFiles,
    commitAppendStagingFiles,
    createAssetResource,
    verifyAssetResource,
    putObject,
    getUnit: (unitId) => unitsById.get(unitId),
    getAllUnits: () => [...unitsById.values()],
    getDiscardedUnitIds: () => [...discardedUnitIds],
    getPromoteCalls: () => [...promoteCalls],
    getStagingUnitCallCount: (unitId) => {
      if (unitId !== undefined) {
        return getCallsByUnit.get(unitId) ?? 0;
      }
      let sum = 0;
      for (const count of getCallsByUnit.values()) {
        sum += count;
      }
      return sum;
    },
    getPutCallCount: (unitId, storageName) => {
      if (unitId !== undefined && storageName !== undefined) {
        return putCountsByKey.get(`${unitId}:${storageName}`) ?? 0;
      }
      let sum = 0;
      for (const [key, count] of putCountsByKey.entries()) {
        if (unitId === undefined || key.startsWith(`${unitId}:`)) {
          sum += count;
        }
      }
      return sum;
    },
    getTotalNetworkCalls: () => totalNetworkCalls,
    setPutInterceptor: (hook) => {
      beforePutHook = hook;
    },
    setAfterPutHook: (hook) => {
      afterPutHook = hook;
    },
    setSealInterceptor: (hook) => {
      beforeSealHook = hook;
    },
    setPromoteInterceptor: (hook) => {
      beforePromoteHook = hook;
    },
  };
};
