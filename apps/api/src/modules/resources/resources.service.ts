import { Inject, Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { UPLOAD_STORAGE_ORCHESTRATOR } from '#infra/storage/storage.tokens.ts';
import type {
  AdminResourceCreateBody,
  AdminResourceCreateOutput,
  AdminResourceVerifyOutput,
} from '@moelian/contracts/admin';
import {
  isValidChapterUploadStorageName,
  validateChapterUploadManifest,
} from '@moelian/contracts/common';
import type { ChapterUploadFile } from '@moelian/contracts/common';
import type { DbClient, DbTransactionClient, Prisma, Resource } from '@moelian/db';
import { ContentType, ResourceStatus, ResourceType } from '@moelian/db';
import { extractChapterPrefix, normalizeStoragePrefix } from '@moelian/upload-engine/core';
import {
  UPLOAD_ORCHESTRATOR_ERROR_CODES,
  UploadOrchestratorError,
} from '@moelian/upload-engine/server';
import type {
  PromoteChapterInput,
  PromoteChapterResult,
  UploadStorageOrchestrator,
} from '@moelian/upload-engine/server';

import type { ImageDeliveryStyle } from './image-delivery-style.helper.ts';
import { ResourceUrlService } from './resource-url.service.ts';

const invalidUpload = () =>
  new AppError('UPLOAD_STATE_CONFLICT', '上传会话已失效或不属于当前目标，请重新上传');

interface UploadScope {
  contentType: ContentType;
  owner: string;
  suffix?: '.bin';
}

const EXPIRED_RESOURCE_THRESHOLD_MS = 30 * 60 * 1000;
const CANDIDATE_LEASE_REFRESH_INTERVAL_MS = 60_000;

const VERIFY_STYLE_BY_RESOURCE_TYPE: Partial<Record<ResourceType, ImageDeliveryStyle>> = {
  [ResourceType.Cover]: 'cover_md',
  [ResourceType.Avatar]: 'avatar_lg',
};

const EXTRACT_RESOURCE_TYPE_BY_CONTENT_TYPE = {
  [ContentType.Manga]: ResourceType.ExtractManga,
  [ContentType.Novel]: ResourceType.ExtractNovel,
} as const satisfies Readonly<Record<ContentType, ResourceType>>;

const isDirectoryResourceType = (type: ResourceType): boolean => {
  switch (type) {
    case ResourceType.ExtractManga:
    case ResourceType.ExtractNovel:
      return true;
    case ResourceType.Avatar:
    case ResourceType.Cover:
      return false;
  }
  const exhaustive: never = type;
  throw new Error(`未知资源类型: ${String(exhaustive)}`);
};

const buildResourceKey = (id: string, type: ResourceType, ext: string): string =>
  `${type}/${id}.${ext}`;

// 初筛与最终抢占共用同一组引用条件，保护正式、待审及标签资源。
const unreferenced = {
  work: null,
  pendingWork: null,
  chapter: null,
  pendingChapter: null,
  tag: null,
  user: null,
  admin: null,
} satisfies Prisma.ResourceWhereInput;
const expiredResourceFilter = (cutoff: Date): Prisma.ResourceWhereInput => ({
  ...unreferenced,
  status: { in: [ResourceStatus.Pending, ResourceStatus.Deprecated] },
  updated_at: { lt: cutoff },
});

const RESOURCE_WITH_MANGA_META_INCLUDE = {
  mangaMeta: {
    select: {
      pages_meta: true,
    },
  },
} satisfies Prisma.ResourceInclude;

type ResourceWithMangaMeta = Prisma.ResourceGetPayload<{
  include: typeof RESOURCE_WITH_MANGA_META_INCLUDE;
}>;

interface ActivateProductCandidateOptions {
  finalSize?: number;
  mangaPagesMeta?: Prisma.InputJsonValue;
}

@Injectable()
export class ResourcesService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly storage: ObjectStorageService,
    @Inject(UPLOAD_STORAGE_ORCHESTRATOR)
    private readonly orchestrator: UploadStorageOrchestrator,
    private readonly logger: AppLoggerService,
    private readonly resourceUrlService: ResourceUrlService,
  ) {}

  private async signUploadKey(key: string) {
    const url = await this.storage.getPresignedUploadUrl(key);
    if (!url) throw new Error('获取预签名上传链接失败');
    return url;
  }

  async stageWorkCover(bytes: Uint8Array) {
    const key = buildResourceKey(uuidv7(), ResourceType.Cover, 'webp');
    const row = await this.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key,
        size: BigInt(bytes.length),
        status: ResourceStatus.Pending,
      },
      select: { id: true },
    });
    await this.storage.putObject(key, Buffer.from(bytes), 'image/webp');
    return row.id;
  }

  async create(
    input: AdminResourceCreateBody,
    creatorId?: number,
  ): Promise<AdminResourceCreateOutput> {
    const key = buildResourceKey(uuidv7(), input.type, input.ext);
    const url = await this.signUploadKey(key);

    const resource = await this.db.resource.create({
      data: {
        type: input.type,
        creator_id: creatorId,
        key,
        size: BigInt(input.size),
        status: ResourceStatus.Pending,
      },
    });

    return {
      id: resource.id,
      url,
    };
  }

  async verify(id: number): Promise<AdminResourceVerifyOutput> {
    const resource = await this.db.resource.findUnique({ where: { id } });
    if (resource?.creator_id !== null || isDirectoryResourceType(resource.type)) {
      throw new AppError('NOT_FOUND', '资源不存在');
    }
    if (resource.cleanup_claimed_at !== null) {
      throw new AppError('RESOURCE_NOT_UPLOADED', '资源已过期或正在清理，请重新上传');
    }

    const verification = await this.orchestrator.verifySingleAsset(
      resource.key,
      Number(resource.size),
    );
    if (!verification.ok) {
      throw new AppError('RESOURCE_NOT_UPLOADED');
    }

    if (resource.status === ResourceStatus.Pending) {
      const refreshed = await this.db.resource.updateMany({
        where: { id, status: ResourceStatus.Pending, cleanup_claimed_at: null },
        data: { updated_at: new Date() },
      });
      if (refreshed.count !== 1) {
        const latest = await this.db.resource.findUnique({
          where: { id },
          select: { cleanup_claimed_at: true },
        });
        if (!latest) {
          throw new AppError('RESOURCE_NOT_UPLOADED', '资源已过期或正在清理，请重新上传');
        }
        if (latest.cleanup_claimed_at !== null) {
          throw new AppError('RESOURCE_NOT_UPLOADED', '资源已过期或正在清理，请重新上传');
        }
      }
    }

    return {
      id: resource.id,
      url: this.resourceUrlService.resolveUrl(
        resource.key,
        VERIFY_STYLE_BY_RESOURCE_TYPE[resource.type],
      ),
      verified: true,
    };
  }

  /** 在事务内原子绑定/释放用户资源（消费临时上传、激活正式对象、废弃旧资源）。 */
  async bindUserResourceInTx(
    tx: DbTransactionClient,
    scope: Pick<Resource, 'type'> & {
      creatorId: number;
      resourceId: number | null;
      pendingResourceId?: number | null;
      replacedResourceId: number | null;
    },
  ): Promise<void> {
    const { type, creatorId, resourceId, pendingResourceId, replacedResourceId } = scope;
    if (resourceId === replacedResourceId && !pendingResourceId) return;
    const owner = { creator_id: creatorId, type, cleanup_claimed_at: null };
    if (pendingResourceId) {
      const consumed = await tx.resource.updateMany({
        where: { ...owner, id: pendingResourceId, status: ResourceStatus.Pending },
        data: { status: ResourceStatus.Deprecated },
      });
      if (consumed.count !== 1) {
        throw new AppError('RESOURCE_INVALID');
      }
    }
    if (resourceId !== null && resourceId !== replacedResourceId) {
      const activated = await tx.resource.updateMany({
        where: { ...owner, id: resourceId, status: ResourceStatus.Deprecated },
        data: { status: ResourceStatus.Active },
      });
      if (activated.count !== 1) {
        throw new AppError('RESOURCE_INVALID');
      }
    }
    if (replacedResourceId !== null && replacedResourceId !== resourceId) {
      const deprecated = await tx.resource.updateMany({
        where: { ...owner, id: replacedResourceId, status: ResourceStatus.Active },
        data: { status: ResourceStatus.Deprecated },
      });
      if (deprecated.count !== 1) {
        throw new AppError('RESOURCE_INVALID');
      }
    }
  }

  async findById(id: number, status?: ResourceStatus): Promise<Resource | null> {
    return this.db.resource.findFirst({
      where: {
        id,
        status,
      },
    });
  }

  async requireActive(id: number | null): Promise<Resource> {
    if (id === null) {
      throw new AppError('RESOURCE_NOT_READY');
    }
    const resource = await this.findById(id, ResourceStatus.Active);
    if (!resource) {
      throw new AppError('RESOURCE_NOT_READY');
    }
    return resource;
  }

  async requireActiveWithMangaMeta(id: number | null): Promise<ResourceWithMangaMeta> {
    if (id === null) {
      throw new AppError('RESOURCE_NOT_READY');
    }
    const resource = await this.db.resource.findFirst({
      where: {
        id,
        status: ResourceStatus.Active,
      },
      include: RESOURCE_WITH_MANGA_META_INCLUDE,
    });
    if (!resource) {
      throw new AppError('RESOURCE_NOT_READY');
    }
    return resource;
  }

  /** 原子校验资源存在、类型匹配、处于 Pending 且未被 GC 抢占后置为 Active，否则抛 RESOURCE_INVALID。 */
  async activateInTx(
    id: number,
    expectedType: ResourceType,
    tx: DbTransactionClient,
  ): Promise<void> {
    const updated = await tx.resource.updateMany({
      where: {
        id,
        type: expectedType,
        creator_id: null,
        status: ResourceStatus.Pending,
        cleanup_claimed_at: null,
      },
      data: {
        status: ResourceStatus.Active,
      },
    });
    if (updated.count !== 1) {
      throw new AppError('RESOURCE_INVALID');
    }
  }

  async releaseInTx(
    ids: Array<number | null | undefined>,
    tx: DbTransactionClient,
    now: Date = new Date(),
  ): Promise<void> {
    const validIds = [
      ...new Set(ids.filter((value): value is number => typeof value === 'number')),
    ];
    if (validIds.length === 0) return;
    await tx.resource.updateMany({
      where: { id: { in: validIds }, creator_id: null },
      data: {
        status: ResourceStatus.Pending,
        cleanup_claimed_at: null,
        updated_at: now,
      },
    });
  }

  async swapResourceInTx(
    nextId: number | null | undefined,
    previousId: number | null | undefined,
    expectedType: ResourceType,
    tx: DbTransactionClient,
    now: Date = new Date(),
  ): Promise<void> {
    if (nextId === undefined || nextId === previousId) {
      return;
    }
    if (typeof nextId === 'number') {
      await this.activateInTx(nextId, expectedType, tx);
    }
    if (typeof previousId === 'number') {
      await this.releaseInTx([previousId], tx, now);
    }
  }

  resolveExtractResourceType(contentType: ContentType): ResourceType {
    return EXTRACT_RESOURCE_TYPE_BY_CONTENT_TYPE[contentType];
  }

  validateUploadFiles(type: ContentType, files: Array<ChapterUploadFile>) {
    const manifest = validateChapterUploadManifest(type, files);
    if (!manifest.valid)
      throw new AppError('BAD_REQUEST', manifest.issues[0]?.message ?? '上传文件清单无效');
    return manifest.totalBytes;
  }

  private signFiles<T extends { storageName: string }>(
    prefix: string,
    files: Array<T>,
    suffix = '',
  ) {
    return Promise.all(
      files.map(async (file) => ({
        ...file,
        url: await this.signUploadKey(prefix + file.storageName + suffix),
      })),
    );
  }

  // 作品、漫画补页和投稿使用各自的目录。仅由已完成业务鉴权的服务构造 scope。
  async startChapterUpload(scope: UploadScope, files: Array<ChapterUploadFile>) {
    const prefix = extractChapterPrefix(scope.contentType, scope.owner, uuidv7());
    const slots = files.map(({ storageName, size }) => ({ storageName, size }));
    const signed = await this.signFiles(prefix, slots, scope.suffix);
    const resourceId = await this.createProductCandidate(
      scope.contentType,
      prefix,
      files.reduce((sum, file) => sum + file.size, 0),
    );
    return { resourceId, files: signed };
  }

  async requirePendingUpload(scope: UploadScope, id: number, size?: number) {
    const resource = await this.findById(id, ResourceStatus.Pending);
    const expected = this.resolveExtractResourceType(scope.contentType);
    const root = expected + '/' + scope.owner + '/';
    if (
      resource?.cleanup_claimed_at !== null ||
      resource.type !== expected ||
      !resource.key.endsWith('/')
    )
      throw invalidUpload();
    let prefix: string;
    try {
      prefix = normalizeStoragePrefix(resource.key);
    } catch {
      throw invalidUpload();
    }
    if (!prefix.startsWith(root) || prefix.length <= root.length) throw invalidUpload();
    if (size !== undefined && resource.size !== BigInt(size))
      throw new AppError('UPLOAD_STATE_CONFLICT', '上传文件总大小与初始化会话不一致');
    return { resource, prefix };
  }

  async renewChapterUpload(
    scope: UploadScope,
    resourceId: number,
    names: Array<string>,
    size?: number,
  ) {
    for (const name of names) {
      if (!isValidChapterUploadStorageName(scope.contentType, name))
        throw new AppError(
          'BAD_REQUEST',
          scope.contentType === ContentType.Manga
            ? '漫画章节仅允许受支持格式的连续页码文件名'
            : '小说章节仅允许 index.json 及受支持格式的插图文件名',
        );
    }
    const { prefix } = await this.requirePendingUpload(scope, resourceId, size);
    await this.touchProductCandidate(resourceId);
    const files = await this.signFiles(
      prefix,
      names.map((storageName) => ({ storageName })),
      scope.suffix,
    );
    return { resourceId, files };
  }

  async createProductCandidate(
    contentType: ContentType,
    prefix: string,
    size: number,
  ): Promise<number> {
    const resource = await this.db.resource.create({
      data: {
        type: this.resolveExtractResourceType(contentType),
        key: prefix,
        size: BigInt(size),
        status: ResourceStatus.Pending,
      },
    });
    return resource.id;
  }

  async resizePendingProduct(id: number, size: number): Promise<void> {
    const result = await this.db.resource.updateMany({
      where: { id, status: ResourceStatus.Pending, cleanup_claimed_at: null },
      data: { size: BigInt(size), updated_at: new Date() },
    });
    if (result.count !== 1) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '产物已被清理任务接管，请重新确认');
    }
  }

  async touchProductCandidate(id: number): Promise<void> {
    const result = await this.db.resource.updateMany({
      where: { id, status: ResourceStatus.Pending, cleanup_claimed_at: null },
      data: { updated_at: new Date() },
    });
    if (result.count !== 1) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '产物已被清理任务接管，请重新确认');
    }
  }

  /** 将源文件映射复制到候选产物目录，内置每 60s 租期续签并将校验异常收口为 UPLOAD_PRODUCT_INVALID。 */
  async copyToProductCandidate(
    candidateId: number,
    input: Omit<PromoteChapterInput, 'onProgress'>,
  ): Promise<PromoteChapterResult> {
    let refreshedAt = performance.now();
    try {
      return await this.orchestrator.promoteChapter({
        ...input,
        onProgress: async () => {
          if (performance.now() - refreshedAt > CANDIDATE_LEASE_REFRESH_INTERVAL_MS) {
            await this.touchProductCandidate(candidateId);
            refreshedAt = performance.now();
          }
        },
      });
    } catch (error: unknown) {
      if (
        error instanceof UploadOrchestratorError &&
        (error.code === UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_INVALID_PLAN ||
          error.code === UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_VERIFICATION_FAILED)
      ) {
        throw new AppError('UPLOAD_PRODUCT_INVALID', error.message, { cause: error });
      }
      throw error;
    }
  }

  async validateAndActivateProductCandidateInTx(
    candidateId: number,
    expectedPrefix: string,
    expectedSize: number,
    tx: DbTransactionClient,
    options?: ActivateProductCandidateOptions,
  ): Promise<void> {
    const candidate = await tx.resource.findFirst({
      where: { id: candidateId, status: ResourceStatus.Pending, cleanup_claimed_at: null },
    });
    if (!candidate) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '产物已被清理任务接管，请重新确认');
    }
    if (!candidate.key.startsWith(expectedPrefix) || candidate.size !== BigInt(expectedSize)) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '上传产物与当前会话不匹配');
    }

    const activated = await tx.resource.updateMany({
      where: { id: candidateId, status: ResourceStatus.Pending, cleanup_claimed_at: null },
      data: {
        status: ResourceStatus.Active,
        size: options?.finalSize !== undefined ? BigInt(options.finalSize) : undefined,
      },
    });
    if (activated.count !== 1) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '产物已被清理任务接管，请重新确认');
    }

    if (options?.mangaPagesMeta !== undefined && candidate.type === ResourceType.ExtractManga) {
      await tx.mangaResourceMeta.create({
        data: {
          resource_id: candidateId,
          pages_meta: options.mangaPagesMeta,
        },
      });
    }
  }

  /** 抢占与候选产物续租/启用互斥；更新租期防止并行清理重复处理。 */
  async claimExpired(id: number, cutoff: Date, now: Date): Promise<boolean> {
    const result = await this.db.resource.updateMany({
      where: {
        id,
        ...expiredResourceFilter(cutoff),
      },
      data: {
        cleanup_claimed_at: now,
        updated_at: now,
      },
    });
    return result.count === 1;
  }

  async cleanExpiredResources(runAt: Date): Promise<number> {
    const cutoff = new Date(runAt.getTime() - EXPIRED_RESOURCE_THRESHOLD_MS);
    // 第一次发现孤立文件只标记，至少再等待一个过期窗口才允许清理。
    await this.db.resource.updateMany({
      where: {
        ...unreferenced,
        status: ResourceStatus.Active,
        type: { in: [ResourceType.Cover, ResourceType.ExtractManga, ResourceType.ExtractNovel] },
        updated_at: { lt: cutoff },
        cleanup_claimed_at: null,
      },
      data: {
        status: ResourceStatus.Deprecated,
        updated_at: new Date(Math.max(Date.now(), runAt.getTime())),
      },
    });
    const resources = await this.db.resource.findMany({
      where: expiredResourceFilter(cutoff),
      select: {
        status: true,
        id: true,
        type: true,
        key: true,
      },
    });
    let cleaned = 0;

    for (const item of resources) {
      try {
        // 历史目录只允许清理独立章节目录，避免异常父目录前缀覆盖仍在使用的文件。
        if (item.status === ResourceStatus.Deprecated && isDirectoryResourceType(item.type)) {
          const prefix = normalizeStoragePrefix(item.key);
          if (
            prefix !== item.key ||
            !prefix.startsWith(item.type + '/') ||
            prefix.split('/').length !== 4
          )
            continue;
          // oxlint-disable-next-line eslint/no-await-in-loop -- 按目录核对嵌套引用后再抢占
          const nested = await this.db.resource.findFirst({
            where: { key: { startsWith: prefix }, id: { not: item.id } },
            select: { id: true },
          });
          if (nested) continue;
        }
        // 逐条按真实执行时刻抢占（且不早于 runAt），既防止历史回放缩短退避窗，也保证未来 runAt 重跑幂等。
        const claimedAt = new Date(Math.max(Date.now(), runAt.getTime()));
        // oxlint-disable-next-line eslint/no-await-in-loop -- 按序抢占与清理外部 COS 对象，避免并发冲击连接池与对象存储
        const claimed = await this.claimExpired(item.id, cutoff, claimedAt);
        if (!claimed) continue;
        if (isDirectoryResourceType(item.type)) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- 与抢占严格串行，确保对象存储清理成功后再删 DB
          await this.orchestrator.deletePrefix(item.key);
        } else {
          // oxlint-disable-next-line eslint/no-await-in-loop -- 与抢占严格串行，确保对象存储清理成功后再删 DB
          await this.storage.deleteObject(item.key);
        }
        // oxlint-disable-next-line eslint/no-await-in-loop -- 与对象存储删除严格串行
        await this.db.resource.delete({ where: { id: item.id } });
        cleaned += 1;
        this.logger.info('过期资源清理成功', { resource_id: item.id, resource_key: item.key });
      } catch (error: unknown) {
        this.logger.warn('过期资源清理失败', {
          resource_id: item.id,
          resource_key: item.key,
          error,
        });
      }
    }

    return cleaned;
  }
}
