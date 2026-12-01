import { Injectable } from '@nestjs/common';

import type {
  AdminTagAllItem,
  AdminTagCreateOutput,
  AdminTagListOutput,
  AdminTagListQuery,
  AdminTagSaveBody,
  AdminTagSyncWorksOutput,
  AdminTagWorkBinding,
} from '@moelian/contracts/admin';
import { splitClassificationTags } from '@moelian/contracts/common';
import type { PublicTagItem } from '@moelian/contracts/public';
import type { Tag } from '@moelian/db';
import { isUniqueConstraintError } from '@moelian/db';

import { AppDomainError } from '../../infra/orpc/domain-error.ts';
import { ResourcesService } from '../resources/resources.service.ts';
import { TagsMapper } from './tags.mapper.ts';
import { TagsRepository } from './tags.repository.ts';

@Injectable()
export class TagsService {
  constructor(
    private readonly repository: TagsRepository,
    private readonly mapper: TagsMapper,
    private readonly resourcesService: ResourcesService,
  ) {}

  async listAllPublic(): Promise<Array<PublicTagItem>> {
    const items = await this.repository.listAllWithEnabledWorkCount();
    return items.map((item) => this.mapper.toPublicItem(item));
  }

  async listForAdmin(query: AdminTagListQuery): Promise<AdminTagListOutput> {
    const { items, total } = await this.repository.listForAdmin({
      id: query.id,
      content: query.content,
      page: query.page,
      limit: query.limit,
    });
    return {
      items: items.map((item) => this.mapper.toAdminListItem(item)),
      total,
    };
  }

  async listAllAdmin(): Promise<Array<AdminTagAllItem>> {
    const items = await this.repository.listAllWithEnabledWorkCount();
    return items.map((item) => this.mapper.toAdminAllItem(item));
  }

  async create(input: AdminTagSaveBody): Promise<AdminTagCreateOutput> {
    const existing = await this.repository.findActiveByContent(input.content);
    if (existing) {
      throw new AppDomainError('TAG_CONFLICT');
    }
    try {
      const coverId = input.coverId ?? null;
      const now = new Date();
      const created = await this.repository.runTransaction(async (tx) => {
        const tag = await this.repository.create(input.content, coverId, now, tx);
        if (coverId !== null) {
          await this.resourcesService.enableInTx(coverId, tx);
        }
        return tag;
      });
      return { id: created.id };
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppDomainError('TAG_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  async update(id: number, input: AdminTagSaveBody): Promise<void> {
    const tag = await this.repository.findActiveById(id);
    if (!tag) {
      throw new AppDomainError('TAG_NOT_FOUND');
    }
    if (input.content !== tag.content) {
      const existing = await this.repository.findActiveByContent(input.content);
      if (existing) {
        throw new AppDomainError('TAG_CONFLICT');
      }
    }
    try {
      const now = new Date();
      await this.repository.runTransaction(async (tx) => {
        await this.repository.update(
          id,
          { content: input.content, nextCoverId: input.coverId },
          now,
          tx,
        );
        await this.resourcesService.swapResourceInTx(input.coverId, tag.cover_id, tx);
      });
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppDomainError('TAG_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  /**
   * 按勾选结果增量同步标签与作品绑定：同一作品以最后一次提交为准；
   * 在自有仓储内直接校验作品有效数量，避免反向依赖 WorksModule 形成循环依赖。
   */
  async syncWorks(
    tagId: number,
    bindings: ReadonlyArray<AdminTagWorkBinding>,
  ): Promise<AdminTagSyncWorksOutput> {
    const tag = await this.repository.findActiveById(tagId);
    if (!tag) {
      throw new AppDomainError('TAG_NOT_FOUND');
    }

    const deduplicated = new Map<number, boolean>();
    for (const binding of bindings) {
      deduplicated.set(binding.workId, binding.bound);
    }
    const workIds = [...deduplicated.keys()];
    if (workIds.length === 0) {
      return { added: 0, removed: 0 };
    }

    const validCount = await this.repository.countValidWorksByIds(workIds);
    if (validCount !== workIds.length) {
      throw new AppDomainError('BAD_REQUEST', '存在无效或已删除的作品 ID');
    }

    const bindWorkIds: Array<number> = [];
    const unbindWorkIds: Array<number> = [];
    for (const [workId, bound] of deduplicated) {
      if (bound) {
        bindWorkIds.push(workId);
      } else {
        unbindWorkIds.push(workId);
      }
    }

    return this.repository.syncWorkBindings(tagId, bindWorkIds, unbindWorkIds);
  }

  async delete(id: number): Promise<void> {
    const tag = await this.repository.findActiveById(id);
    if (!tag) {
      throw new AppDomainError('TAG_NOT_FOUND');
    }
    const bindCount = await this.repository.countBoundWorks(id);
    if (bindCount > 0) {
      throw new AppDomainError('TAG_IN_USE');
    }
    const now = new Date();
    await this.repository.runTransaction(async (tx) => {
      await this.repository.softDelete(id, now, tx);
      await this.resourcesService.disableInTx([tag.cover_id], tx);
    });
  }

  async countValidTagsByIds(ids: ReadonlyArray<number>): Promise<number> {
    return this.repository.countValidTagsByIds(ids);
  }

  async findActiveTagsByIds(ids: ReadonlyArray<number>): Promise<Array<Tag>> {
    return this.repository.findActiveByIds(ids);
  }

  async findTagContentsByIds(ids: ReadonlyArray<number>): Promise<Map<number, string>> {
    const rows = await this.repository.findContentsByIds(ids);
    return new Map(rows.map((row) => [row.id, row.content]));
  }

  async hasCompleteActiveEndingTags(): Promise<boolean> {
    const tags = await this.repository.findActiveEndingTags();
    return splitClassificationTags(tags).hasCompleteEndings;
  }
}
