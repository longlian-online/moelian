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
import { ContentType, ResourceType } from '@moelian/contracts/common';
import type { DbClient, DbTransactionClient, JsonValue, Models, Scalars, Shape } from '@moelian/db';
import { and, optionalFilters, staticDb } from '@moelian/db';
import { singleAssetObjectKey } from '@moelian/upload-engine/core';
import type {
  PromoteChapterInput,
  PromoteChapterResult,
  UploadStorageOrchestrator,
} from '@moelian/upload-engine/server';
import {
  UPLOAD_ORCHESTRATOR_ERROR_CODES,
  UploadOrchestratorError,
} from '@moelian/upload-engine/server';

import type { ImageDeliveryStyle } from './image-delivery-style.helper.ts';
import { ResourceUrlService } from './resource-url.service.ts';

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

const RESOURCE_STATUS = staticDb.nativeEnums.public.ResourceStatus.members;
const RECLAIMABLE_STATUSES = [RESOURCE_STATUS.Pending, RESOURCE_STATUS.Deprecated];

type ResourceWithMangaMeta = Shape<Models.public_Resource, { mangaMeta: { '+': 'pages_meta' } }>;

interface ActivateProductCandidateOptions {
  finalSize?: number;
  mangaPagesMeta?: JsonValue;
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

  async create(
    input: AdminResourceCreateBody,
    creatorId?: number,
  ): Promise<AdminResourceCreateOutput> {
    const key = singleAssetObjectKey(input.type, uuidv7(), input.ext);
    const url = await this.storage.getPresignedUploadUrl(key);
    if (!url) {
      throw new Error('获取预签名上传链接失败');
    }

    const resource = await this.db.orm.public.Resource.create({
      type: input.type,
      creator_id: creatorId ?? null,
      key,
      size: BigInt(input.size),
      status: RESOURCE_STATUS.Pending,
    });

    return {
      id: resource.id,
      url,
    };
  }

  async verify(id: number): Promise<AdminResourceVerifyOutput> {
    const resource = await this.db.orm.public.Resource.whereUnique({ id }).first();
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

    if (resource.status === RESOURCE_STATUS.Pending) {
      const refreshedCount = await this.db.orm.public.Resource.where({
        id,
        status: RESOURCE_STATUS.Pending,
        cleanup_claimed_at: null,
      }).updateAndCount({ updated_at: new Date() });
      if (refreshedCount !== 1) {
        const latest = await this.db.orm.public.Resource.whereUnique({ id })
          .select('cleanup_claimed_at')
          .first();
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
    scope: Shape<Models.public_Resource, { '+': 'type' }> & {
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
      const consumed = await tx.orm.public.Resource.where({
        ...owner,
        id: pendingResourceId,
        status: RESOURCE_STATUS.Pending,
      }).updateAndCount({ status: RESOURCE_STATUS.Deprecated });
      if (consumed !== 1) {
        throw new AppError('RESOURCE_INVALID');
      }
    }
    if (resourceId !== null && resourceId !== replacedResourceId) {
      const activated = await tx.orm.public.Resource.where({
        ...owner,
        id: resourceId,
        status: RESOURCE_STATUS.Deprecated,
      }).updateAndCount({ status: RESOURCE_STATUS.Active });
      if (activated !== 1) {
        throw new AppError('RESOURCE_INVALID');
      }
    }
    if (replacedResourceId !== null && replacedResourceId !== resourceId) {
      const deprecated = await tx.orm.public.Resource.where({
        ...owner,
        id: replacedResourceId,
        status: RESOURCE_STATUS.Active,
      }).updateAndCount({ status: RESOURCE_STATUS.Deprecated });
      if (deprecated !== 1) {
        throw new AppError('RESOURCE_INVALID');
      }
    }
  }

  async findById(
    id: number,
    status?: Models.public_Resource['status'],
  ): Promise<Scalars<Models.public_Resource> | null> {
    return this.db.orm.public.Resource.where({ id }).with(optionalFilters({ status })).first();
  }

  async requireActive(id: number | null): Promise<Scalars<Models.public_Resource>> {
    if (id === null) {
      throw new AppError('RESOURCE_NOT_READY');
    }
    const resource = await this.findById(id, RESOURCE_STATUS.Active);
    if (!resource) {
      throw new AppError('RESOURCE_NOT_READY');
    }
    return resource;
  }

  async requireActiveWithMangaMeta(id: number | null): Promise<ResourceWithMangaMeta> {
    if (id === null) {
      throw new AppError('RESOURCE_NOT_READY');
    }
    const resource = await this.db.orm.public.Resource.where({
      id,
      status: RESOURCE_STATUS.Active,
    })
      .include('mangaMeta', (meta) => meta.select('pages_meta'))
      .first();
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
    const updatedCount = await tx.orm.public.Resource.where({
      id,
      type: expectedType,
      creator_id: null,
      status: RESOURCE_STATUS.Pending,
      cleanup_claimed_at: null,
    }).updateAndCount({
      status: RESOURCE_STATUS.Active,
    });
    if (updatedCount !== 1) {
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
    await tx.orm.public.Resource.where((r) =>
      and(r.id.in(validIds), r.creator_id.isNull()),
    ).updateAndCount({
      status: RESOURCE_STATUS.Pending,
      cleanup_claimed_at: null,
      updated_at: now,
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

  async createProductCandidate(
    contentType: ContentType,
    prefix: string,
    size: number,
  ): Promise<number> {
    const resource = await this.db.orm.public.Resource.create({
      type: this.resolveExtractResourceType(contentType),
      key: prefix,
      size: BigInt(size),
      status: RESOURCE_STATUS.Pending,
    });
    return resource.id;
  }

  async touchProductCandidate(id: number): Promise<void> {
    const updatedCount = await this.db.orm.public.Resource.where({
      id,
      status: RESOURCE_STATUS.Pending,
      cleanup_claimed_at: null,
    }).updateAndCount({ updated_at: new Date() });
    if (updatedCount !== 1) {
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
    const candidate = await tx.orm.public.Resource.where({
      id: candidateId,
      status: RESOURCE_STATUS.Pending,
      cleanup_claimed_at: null,
    }).first();
    if (!candidate) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '产物已被清理任务接管，请重新确认');
    }
    if (!candidate.key.startsWith(expectedPrefix) || candidate.size !== BigInt(expectedSize)) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '上传产物与当前会话不匹配');
    }

    const activatedCount = await tx.orm.public.Resource.where({
      id: candidateId,
      status: RESOURCE_STATUS.Pending,
      cleanup_claimed_at: null,
    }).updateAndCount({
      status: RESOURCE_STATUS.Active,
      size: options?.finalSize !== undefined ? BigInt(options.finalSize) : undefined,
    });
    if (activatedCount !== 1) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '产物已被清理任务接管，请重新确认');
    }

    if (options?.mangaPagesMeta !== undefined && candidate.type === ResourceType.ExtractManga) {
      await tx.orm.public.MangaResourceMeta.create({
        resource_id: candidateId,
        pages_meta: options.mangaPagesMeta,
      });
    }
  }

  /** 抢占与候选产物续租/启用互斥；更新租期防止并行清理重复处理。 */
  async claimExpired(id: number, cutoff: Date, now: Date): Promise<boolean> {
    const updatedCount = await this.db.orm.public.Resource.where((r) =>
      and(r.id.eq(id), r.status.in(RECLAIMABLE_STATUSES), r.updated_at.lt(cutoff)),
    ).updateAndCount({
      cleanup_claimed_at: now,
      updated_at: now,
    });
    return updatedCount === 1;
  }

  async cleanExpiredResources(runAt: Date): Promise<number> {
    const cutoff = new Date(runAt.getTime() - EXPIRED_RESOURCE_THRESHOLD_MS);
    const resources = await this.db.orm.public.Resource.where((r) =>
      and(r.status.in(RECLAIMABLE_STATUSES), r.updated_at.lt(cutoff)),
    )
      .select('id', 'type', 'key')
      .all();
    let cleaned = 0;

    for (const item of resources) {
      try {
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
        await this.db.orm.public.Resource.where({ id: item.id }).deleteFirst();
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
