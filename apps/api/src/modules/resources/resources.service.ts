import { Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';

import type { AdminResourceCreateBody, AdminResourceCreateOutput } from '@moelian/contracts/admin';
import type { ContentType, DbTransactionClient, Resource, ResourceType, Status } from '@moelian/db';

import { CosService } from '../../infra/cos/cos.service.ts';
import { AppLoggerService } from '../../infra/observability/logger.service.ts';
import { AppDomainError } from '../../infra/orpc/domain-error.ts';
import { ResourcesRepository } from './resources.repository.ts';

const EXPIRED_RESOURCE_THRESHOLD_MS = 30 * 60 * 1000;

const buildResourceKey = (name: string, type: ResourceType, ext: string): string =>
  `${type}/${name}.${ext}`;

@Injectable()
export class ResourcesService {
  constructor(
    private readonly repository: ResourcesRepository,
    private readonly cos: CosService,
    private readonly logger: AppLoggerService,
  ) {}

  async create(input: AdminResourceCreateBody): Promise<AdminResourceCreateOutput> {
    const name = uuidv7();
    const key = buildResourceKey(name, input.type, input.ext);
    const url = this.cos.getPresignedUploadUrl(key);
    if (!url) {
      throw new AppDomainError('INTERNAL_SERVER_ERROR', '获取预签名上传链接失败');
    }

    const resource = await this.repository.create({
      type: input.type,
      key,
      name,
      ext: input.ext,
      size: input.size,
    });

    return {
      id: resource.id,
      url,
    };
  }

  async findById(id: number, status?: Status): Promise<Resource | null> {
    return this.repository.findById(id, status);
  }

  async enableInTx(id: number, tx: DbTransactionClient): Promise<void> {
    await this.repository.enableById(id, tx);
  }

  async disableInTx(
    ids: ReadonlyArray<number | null | undefined>,
    tx: DbTransactionClient,
    touchUpdatedAt?: Date,
  ): Promise<void> {
    const validIds = ids.filter((value): value is number => typeof value === 'number');
    await this.repository.disableByIds(validIds, tx, touchUpdatedAt);
  }

  /** 在同一事务中切换单资源绑定（如封面）：启用新资源并禁用旧资源。 */
  async swapResourceInTx(
    nextId: number | null | undefined,
    previousId: number | null | undefined,
    tx: DbTransactionClient,
  ): Promise<void> {
    if (typeof nextId === 'number' && nextId !== previousId) {
      await this.repository.enableById(nextId, tx);
    }
    if (typeof previousId === 'number' && nextId !== undefined && previousId !== nextId) {
      await this.repository.disableByIds([previousId], tx);
    }
  }

  async createProductCandidate(
    contentType: ContentType,
    prefix: string,
    size: number,
  ): Promise<number> {
    return this.repository.createProductCandidate(contentType, prefix, size);
  }

  async touchProductCandidate(id: number): Promise<void> {
    const touched = await this.repository.touchProductCandidate(id, new Date());
    if (!touched) {
      throw new AppDomainError('UPLOAD_STATE_CONFLICT', '产物已被清理任务接管，请重新确认');
    }
  }

  async validateAndActivateProductCandidateInTx(
    candidateId: number,
    expectedPrefix: string,
    expectedSize: number,
    tx: DbTransactionClient,
  ): Promise<void> {
    const candidate = await this.repository.findPendingProductCandidate(candidateId, tx);
    if (
      !candidate ||
      !candidate.key.startsWith(expectedPrefix) ||
      candidate.size !== expectedSize
    ) {
      throw new AppDomainError('UPLOAD_STATE_CONFLICT', '上传产物不属于当前批次');
    }

    const activated = await this.repository.activateProductCandidate(candidateId, tx);
    if (!activated) {
      throw new AppDomainError('UPLOAD_STATE_CONFLICT', '产物已被清理任务接管，请重新确认');
    }
  }

  /**
   * 顺序抢占并清理 Disable 超过 30 分钟的过期资源：
   * 先原子抢占 → 删除 COS 对象/目录 → 删除 DB 记录，单项异常仅记录告警不阻断其余资源。
   */
  async cleanExpiredResources(): Promise<number> {
    const cutoff = new Date(Date.now() - EXPIRED_RESOURCE_THRESHOLD_MS);
    const resources = await this.repository.listExpired(cutoff);
    let cleaned = 0;

    for (const item of resources) {
      try {
        const now = new Date();
        // oxlint-disable-next-line eslint/no-await-in-loop -- 按序抢占与清理外部 COS 对象，避免并发冲击连接池与对象存储
        const claimed = await this.repository.claimExpired(item.id, cutoff, now);
        if (!claimed) continue;
        // oxlint-disable-next-line eslint/no-await-in-loop -- 与抢占严格串行，确保 COS 清理成功后再删 DB
        await this.cos.deleteObjectByKey(item.key);
        // oxlint-disable-next-line eslint/no-await-in-loop -- 与 COS 删除严格串行
        await this.repository.deleteById(item.id);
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
