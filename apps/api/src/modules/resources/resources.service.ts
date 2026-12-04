import { Inject, Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';

import type { AdminResourceCreateBody, AdminResourceCreateOutput } from '@moelian/contracts/admin';
import type { DbClient, DbTransactionClient, Resource } from '@moelian/db';
import { ContentType, ResourceType, Status } from '@moelian/db';

import { CosService } from '../../infra/cos/cos.service.ts';
import { DB_CLIENT } from '../../infra/db/db.tokens.ts';
import { AppError } from '../../infra/errors/app-error.ts';
import { AppLoggerService } from '../../infra/observability/logger.service.ts';

const EXPIRED_RESOURCE_THRESHOLD_MS = 30 * 60 * 1000;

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
    case ResourceType.Manga:
    case ResourceType.Novel:
      return false;
  }
  const exhaustive: never = type;
  throw new Error(`未知资源类型: ${String(exhaustive)}`);
};

const buildResourceKey = (name: string, type: ResourceType, ext: string): string =>
  `${type}/${name}.${ext}`;

@Injectable()
export class ResourcesService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly cos: CosService,
    private readonly logger: AppLoggerService,
  ) {}

  async create(input: AdminResourceCreateBody): Promise<AdminResourceCreateOutput> {
    const name = uuidv7();
    const key = buildResourceKey(name, input.type, input.ext);
    const url = this.cos.getPresignedUploadUrl(key);
    if (!url) {
      throw new Error('获取预签名上传链接失败');
    }

    const resource = await this.db.resource.create({
      data: {
        type: input.type,
        key,
        name,
        ext: input.ext,
        size: input.size,
      },
    });

    return {
      id: resource.id,
      url,
    };
  }

  async findById(id: number, status?: Status): Promise<Resource | null> {
    return this.db.resource.findFirst({
      where: {
        id,
        status,
      },
    });
  }

  async enableInTx(id: number, tx: DbTransactionClient): Promise<void> {
    await tx.resource.update({
      where: { id },
      data: { status: Status.Enable },
    });
  }

  async disableInTx(
    ids: ReadonlyArray<number | null | undefined>,
    tx: DbTransactionClient,
    touchUpdatedAt?: Date,
  ): Promise<void> {
    const validIds = ids.filter((value): value is number => typeof value === 'number');
    if (validIds.length === 0) return;
    await tx.resource.updateMany({
      where: { id: { in: validIds } },
      data: {
        status: Status.Disable,
        updated_at: touchUpdatedAt,
      },
    });
  }

  async swapResourceInTx(
    nextId: number | null | undefined,
    previousId: number | null | undefined,
    tx: DbTransactionClient,
  ): Promise<void> {
    if (typeof nextId === 'number' && nextId !== previousId) {
      await this.enableInTx(nextId, tx);
    }
    if (typeof previousId === 'number' && nextId !== undefined && previousId !== nextId) {
      await this.disableInTx([previousId], tx);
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
    const resource = await this.db.resource.create({
      data: {
        type: this.resolveExtractResourceType(contentType),
        key: prefix,
        name: prefix,
        ext: '',
        size,
        status: Status.Disable,
      },
    });
    return resource.id;
  }

  async touchProductCandidate(id: number): Promise<void> {
    const result = await this.db.resource.updateMany({
      where: { id, status: Status.Disable, cleanup_claimed_at: null },
      data: { updated_at: new Date() },
    });
    if (result.count !== 1) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '产物已被清理任务接管，请重新确认');
    }
  }

  async validateAndActivateProductCandidateInTx(
    candidateId: number,
    expectedPrefix: string,
    expectedSize: number,
    tx: DbTransactionClient,
  ): Promise<void> {
    const candidate = await tx.resource.findFirst({
      where: { id: candidateId, status: Status.Disable, cleanup_claimed_at: null },
    });
    if (
      !candidate ||
      !candidate.key.startsWith(expectedPrefix) ||
      candidate.size !== expectedSize
    ) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '上传产物不属于当前批次');
    }

    const activated = await tx.resource.updateMany({
      where: { id: candidateId, status: Status.Disable, cleanup_claimed_at: null },
      data: { status: Status.Enable },
    });
    if (activated.count !== 1) {
      throw new AppError('UPLOAD_STATE_CONFLICT', '产物已被清理任务接管，请重新确认');
    }
  }

  /** 抢占与候选产物续租/启用互斥；更新租期防止并行清理重复处理。 */
  async claimExpired(id: number, cutoff: Date, now: Date): Promise<boolean> {
    const result = await this.db.resource.updateMany({
      where: {
        id,
        status: Status.Disable,
        updated_at: { lt: cutoff },
      },
      data: {
        cleanup_claimed_at: now,
        updated_at: now,
      },
    });
    return result.count === 1;
  }

  async cleanExpiredResources(): Promise<number> {
    const cutoff = new Date(Date.now() - EXPIRED_RESOURCE_THRESHOLD_MS);
    const resources = await this.db.resource.findMany({
      where: {
        status: Status.Disable,
        updated_at: { lt: cutoff },
      },
    });
    let cleaned = 0;

    for (const item of resources) {
      try {
        const now = new Date();
        // oxlint-disable-next-line eslint/no-await-in-loop -- 按序抢占与清理外部 COS 对象，避免并发冲击连接池与对象存储
        const claimed = await this.claimExpired(item.id, cutoff, now);
        if (!claimed) continue;
        if (isDirectoryResourceType(item.type)) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- 与抢占严格串行，确保 COS 清理成功后再删 DB
          await this.cos.deleteDirectory(item.key);
        } else {
          // oxlint-disable-next-line eslint/no-await-in-loop -- 与抢占严格串行，确保 COS 清理成功后再删 DB
          await this.cos.deleteObject(item.key);
        }
        // oxlint-disable-next-line eslint/no-await-in-loop -- 与 COS 删除严格串行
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
