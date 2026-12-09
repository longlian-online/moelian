import { countNovelWords, NOVEL_INDEX_FILENAME, NovelIndexSchema } from '@moelian/contracts/common';
import type { ChapterUploadFile } from '@moelian/contracts/common';

import type {
  CommitChapterUploadInput,
  CommitChapterUploadOutput,
  CreateAssetResourceInput,
  CreateAssetResourceOutput,
  InitChapterUploadInput,
  InitChapterUploadOutput,
  PresignChapterUploadInput,
  PresignChapterUploadOutput,
  PutObjectInput,
  UploadTransport,
  VerifyAssetResourceOutput,
} from '../../src/client/transport.ts';
import { createAbortError, XhrUploadError } from '../../src/client/xhr-put.ts';

const PRESIGNED_TTL_MS = 300_000;

interface StoredChapterUploadSession {
  readonly resourceId: number;
  readonly workId: number;
  readonly targetChapterId: number | null;
  readonly originalProductId: number | null;
  readonly title: string | undefined;
  readonly files: ReadonlyArray<ChapterUploadFile>;
  readonly objects: Map<string, Uint8Array>;
  status: 'Pending' | 'Active' | 'Expired';
  chapterId: number | null;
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
  readonly kind: 'chapter' | 'asset';
  readonly resourceId: number;
  readonly storageName?: string;
  readonly issuedAt: number;
}

interface PutHookContext {
  readonly kind: 'chapter' | 'asset';
  readonly resourceId: number;
  readonly storageName?: string;
  readonly attempt: number;
  readonly url: string;
  readonly blob: Blob;
  readonly signal?: AbortSignal;
}

interface CommitCallRecord {
  readonly input: CommitChapterUploadInput;
  readonly chapterId: number;
}

interface PresignCallRecord {
  readonly input: PresignChapterUploadInput;
}

export interface InMemoryTransportOptions {
  readonly now?: () => number;
  readonly onBeforeInit?: (input: InitChapterUploadInput) => Promise<void> | void;
  readonly onBeforePresign?: (
    input: PresignChapterUploadInput,
    signal?: AbortSignal,
  ) => Promise<void> | void;
  readonly onBeforePut?: (ctx: PutHookContext) => Promise<void> | void;
  readonly onAfterPut?: (ctx: PutHookContext) => Promise<void> | void;
  readonly onBeforeCommit?: (
    input: CommitChapterUploadInput,
    signal?: AbortSignal,
  ) => Promise<void> | void;
}

export interface InMemoryUploadTransport extends UploadTransport {
  readonly getSession: (resourceId: number) => StoredChapterUploadSession | undefined;
  readonly getAllSessions: () => ReadonlyArray<StoredChapterUploadSession>;
  readonly getInitCalls: () => ReadonlyArray<InitChapterUploadInput>;
  readonly getPresignCalls: (resourceId?: number) => ReadonlyArray<PresignCallRecord>;
  readonly getCommitCalls: () => ReadonlyArray<CommitCallRecord>;
  readonly getPutCallCount: (resourceId?: number, storageName?: string) => number;
  readonly getTotalNetworkCalls: () => number;
  readonly expireSession: (resourceId: number) => void;
  readonly setPutInterceptor: (
    hook: ((ctx: PutHookContext) => Promise<void> | void) | undefined,
  ) => void;
  readonly setAfterPutHook: (
    hook: ((ctx: PutHookContext) => Promise<void> | void) | undefined,
  ) => void;
  readonly setPresignInterceptor: (
    hook:
      | ((input: PresignChapterUploadInput, signal?: AbortSignal) => Promise<void> | void)
      | undefined,
  ) => void;
  readonly setCommitInterceptor: (
    hook:
      | ((input: CommitChapterUploadInput, signal?: AbortSignal) => Promise<void> | void)
      | undefined,
  ) => void;
}

export class InMemoryDomainError extends Error {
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
  let beforePresignHook = options.onBeforePresign;
  let beforeCommitHook = options.onBeforeCommit;

  const sessionsById = new Map<number, StoredChapterUploadSession>();
  const assetsById = new Map<number, StoredAssetResource>();
  const signedUrls = new Map<string, SignedTokenMeta>();
  const initCalls: Array<InitChapterUploadInput> = [];
  const presignCalls: Array<PresignCallRecord> = [];
  const commitCalls: Array<CommitCallRecord> = [];
  const putCountsByKey = new Map<string, number>();
  const putAttemptsByKey = new Map<string, number>();

  let resourceSeq = 0;
  let chapterSeq = 100;
  let assetSeq = 1;
  let tokenSeq = 0;
  let totalNetworkCalls = 0;

  const issueChapterUrl = (resourceId: number, storageName: string): string => {
    tokenSeq += 1;
    const url = `https://inmemory-cos.test/chapters/${resourceId}/${storageName}?tok=${tokenSeq}`;
    signedUrls.set(url, {
      kind: 'chapter',
      resourceId,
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

  const initChapterUpload = async (
    input: InitChapterUploadInput,
    signal?: AbortSignal,
  ): Promise<InitChapterUploadOutput> => {
    totalNetworkCalls += 1;
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    await options.onBeforeInit?.(input);

    resourceSeq += 1;
    const resourceId = resourceSeq;
    const originalProductId =
      input.targetChapterId !== undefined ? input.targetChapterId * 10 : null;
    const session: StoredChapterUploadSession = {
      resourceId,
      workId: input.workId,
      targetChapterId: input.targetChapterId ?? null,
      originalProductId,
      title: input.title,
      files: [...input.files],
      objects: new Map(),
      status: 'Pending',
      chapterId: null,
      pageCount: null,
      wordCount: null,
    };
    sessionsById.set(resourceId, session);
    initCalls.push(input);

    return {
      resourceId,
      originalProductId,
      files: input.files.map((file) => ({
        storageName: file.storageName,
        size: file.size,
        url: issueChapterUrl(resourceId, file.storageName),
      })),
    };
  };

  const presignChapterUpload = async (
    input: PresignChapterUploadInput,
    signal?: AbortSignal,
  ): Promise<PresignChapterUploadOutput> => {
    totalNetworkCalls += 1;
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    presignCalls.push({ input });
    await beforePresignHook?.(input, signal);
    if (signal?.aborted) {
      throw createAbortError(signal);
    }

    const session = sessionsById.get(input.resourceId);
    if (session?.workId !== input.workId || session.status !== 'Pending') {
      throw new InMemoryDomainError('UPLOAD_STATE_CONFLICT', '上传会话已失效或已被清理', 409);
    }

    return {
      resourceId: session.resourceId,
      files: input.storageNames.map((storageName) => ({
        storageName,
        url: issueChapterUrl(session.resourceId, storageName),
      })),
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
      meta.kind === 'chapter'
        ? `${meta.resourceId}:${meta.storageName ?? ''}`
        : `asset:${meta.resourceId}`;
    const attempt = (putAttemptsByKey.get(countKey) ?? 0) + 1;
    putAttemptsByKey.set(countKey, attempt);

    const hookCtx: PutHookContext = {
      kind: meta.kind,
      resourceId: meta.resourceId,
      storageName: meta.storageName,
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
    if (meta.kind === 'chapter' && meta.storageName !== undefined) {
      const session = sessionsById.get(meta.resourceId);
      if (session?.status !== 'Pending') {
        throw new InMemoryDomainError('UPLOAD_STATE_CONFLICT', '上传会话已不可写', 409);
      }
      session.objects.set(meta.storageName, bytes);
    } else if (meta.kind === 'asset') {
      const asset = assetsById.get(meta.resourceId);
      if (asset === undefined) {
        throw new InMemoryDomainError('NOT_FOUND', '单图资源不存在', 404);
      }
      asset.bytes = bytes;
    }

    putCountsByKey.set(countKey, (putCountsByKey.get(countKey) ?? 0) + 1);
    await afterPutHook?.(hookCtx);
  };

  const commitChapterUpload = async (
    input: CommitChapterUploadInput,
    signal?: AbortSignal,
  ): Promise<CommitChapterUploadOutput> => {
    totalNetworkCalls += 1;
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    await beforeCommitHook?.(input, signal);
    if (signal?.aborted) {
      throw createAbortError(signal);
    }

    const session = sessionsById.get(input.resourceId);
    if (session?.workId !== input.workId || session.status !== 'Pending') {
      throw new InMemoryDomainError('UPLOAD_STATE_CONFLICT', '上传会话不可提交或已过期', 409);
    }
    if (
      input.targetChapterId !== undefined &&
      input.originalProductId !== undefined &&
      input.originalProductId !== session.originalProductId
    ) {
      throw new InMemoryDomainError(
        'UPLOAD_STATE_CONFLICT',
        '目标章节内容已被其他操作更新，请刷新后重试',
        409,
      );
    }

    for (const file of input.files) {
      const obj = session.objects.get(file.storageName);
      if (obj === undefined || obj.byteLength !== file.size) {
        throw new InMemoryDomainError(
          'UPLOAD_PRODUCT_INVALID',
          `文件 ${file.storageName} 缺失或大小不符`,
          400,
        );
      }
    }

    const isNovel = input.files.some((file) => file.storageName === NOVEL_INDEX_FILENAME);
    if (isNovel) {
      const indexBytes = session.objects.get(NOVEL_INDEX_FILENAME);
      if (indexBytes === undefined) {
        throw new InMemoryDomainError('UPLOAD_PRODUCT_INVALID', '缺少小说 index.json', 400);
      }
      const parsedBlocks = NovelIndexSchema.parse(JSON.parse(new TextDecoder().decode(indexBytes)));
      session.pageCount = null;
      session.wordCount = countNovelWords(parsedBlocks);
    } else {
      session.pageCount = input.files.length;
      session.wordCount = null;
    }

    session.status = 'Active';
    chapterSeq += 1;
    const chapterId = input.targetChapterId ?? chapterSeq;
    session.chapterId = chapterId;
    commitCalls.push({ input, chapterId });

    return {
      chapterId,
      workId: input.workId,
      title: input.title ?? `替换目标 #${chapterId}`,
      pageCount: session.pageCount,
      wordCount: session.wordCount,
      published: input.autoPublish === true,
      workPublished: input.publishWork === true,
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
    initChapterUpload,
    presignChapterUpload,
    commitChapterUpload,
    createAssetResource,
    verifyAssetResource,
    putObject,
    getSession: (resourceId) => sessionsById.get(resourceId),
    getAllSessions: () => [...sessionsById.values()],
    getInitCalls: () => [...initCalls],
    getPresignCalls: (resourceId) =>
      resourceId === undefined
        ? [...presignCalls]
        : presignCalls.filter((call) => call.input.resourceId === resourceId),
    getCommitCalls: () => [...commitCalls],
    getPutCallCount: (resourceId, storageName) => {
      if (resourceId !== undefined && storageName !== undefined) {
        return putCountsByKey.get(`${resourceId}:${storageName}`) ?? 0;
      }
      let sum = 0;
      for (const [key, count] of putCountsByKey.entries()) {
        if (resourceId === undefined || key.startsWith(`${resourceId}:`)) {
          sum += count;
        }
      }
      return sum;
    },
    getTotalNetworkCalls: () => totalNetworkCalls,
    expireSession: (resourceId) => {
      const session = sessionsById.get(resourceId);
      if (session !== undefined) {
        session.status = 'Expired';
      }
    },
    setPutInterceptor: (hook) => {
      beforePutHook = hook;
    },
    setAfterPutHook: (hook) => {
      afterPutHook = hook;
    },
    setPresignInterceptor: (hook) => {
      beforePresignHook = hook;
    },
    setCommitInterceptor: (hook) => {
      beforeCommitHook = hook;
    },
  };
};
