import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { WorksService } from '#modules/works/works.service.ts';
import type {
  AdminTagAllItem,
  AdminTagCreateBody,
  AdminTagCreateOutput,
  AdminTagListOutput,
  AdminTagListQuery,
  AdminTagSyncWorksOutput,
  AdminTagUpdateBody,
  AdminTagWorkBinding,
} from '@moelian/contracts/admin';
import {
  MIN_COMPLETE_ENDING_TAGS,
  PublishStatus,
  ResourceType,
  TagKind,
} from '@moelian/contracts/common';
import type { PublicTagItem } from '@moelian/contracts/public';
import type { DbClient, DbTransactionClient, Models, Scalars } from '@moelian/db';
import {
  and,
  escapeLikePattern,
  isUniqueConstraintError,
  notDeleted,
  optionalFilters,
  or,
  toContainsIlikePattern,
} from '@moelian/db';

import { TagsMapper } from './tags.mapper.ts';

@Injectable()
export class TagsService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly mapper: TagsMapper,
    private readonly resourcesService: ResourcesService,
    private readonly worksService: WorksService,
  ) {}

  async listAllPublic(): Promise<Array<PublicTagItem>> {
    const items = await this.db.orm.public.Tag.with(notDeleted)
      .include('cover')
      .include('workTags', (wt) =>
        wt
          .where((row) => row.work.some({ deleted_at: null, status: PublishStatus.Published }))
          .count(),
      )
      .orderBy((t) => t.id.desc())
      .all();
    return items.map((item) => this.mapper.toPublicItem(item));
  }

  async listForAdmin(query: AdminTagListQuery): Promise<AdminTagListOutput> {
    const keywordPattern =
      query.q !== undefined && query.q.length > 0 ? toContainsIlikePattern(query.q) : undefined;
    const filtered = this.db.orm.public.Tag.with(notDeleted)
      .with(optionalFilters({ kind: query.kind }))
      .with((q) =>
        keywordPattern !== undefined ? q.where((t) => t.name.ilike(keywordPattern)) : undefined,
      );

    const skip = (query.page - 1) * query.limit;
    const [{ count: total }, items] = await Promise.all([
      filtered.aggregate((a) => ({ count: a.count() })),
      filtered
        .include('cover')
        .include('workTags', (wt) => wt.where((row) => row.work.some({ deleted_at: null })).count())
        .orderBy([(t) => t.id.desc(), (t) => t.name.asc()])
        .offset(skip)
        .limit(query.limit)
        .all(),
    ]);
    return {
      items: items.map((item) => this.mapper.toAdminListItem(item)),
      total,
    };
  }

  async listAllAdmin(): Promise<Array<AdminTagAllItem>> {
    const items = await this.db.orm.public.Tag.with(notDeleted)
      .include('cover')
      .include('workTags', (wt) => wt.where((row) => row.work.some({ deleted_at: null })).count())
      .orderBy((t) => t.id.desc())
      .all();
    return items.map((item) => this.mapper.toAdminAllItem(item));
  }

  async create(input: AdminTagCreateBody): Promise<AdminTagCreateOutput> {
    const existing = await this.findActiveByNameInsensitive(input.name);
    if (existing) {
      throw new AppError('TAG_CONFLICT');
    }
    try {
      const coverId = input.coverId ?? null;
      const created = await this.db.transaction(async (tx) => {
        if (coverId !== null) {
          await this.resourcesService.activateInTx(coverId, ResourceType.Cover, tx);
        }
        return tx.orm.public.Tag.create({
          name: input.name,
          kind: input.kind,
          cover_id: coverId,
        });
      });
      return { id: created.id };
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppError('TAG_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  async update(id: number, input: AdminTagUpdateBody): Promise<void> {
    try {
      const now = new Date();
      await this.db.transaction(async (tx) => {
        // FOR UPDATE 与子表外键 FOR KEY SHARE 互斥，保障 TAG_KIND_LOCKED 并发不变量并避免 cover_id 唯一键锁升级。
        const tag = await tx.orm.public.Tag.where({ id }).with(notDeleted).forUpdate().first();
        if (!tag) {
          throw new AppError('TAG_NOT_FOUND');
        }
        if (input.name.toLowerCase() !== tag.name.toLowerCase()) {
          const existing = await this.findActiveByNameInsensitive(input.name, tx);
          if (existing && existing.id !== id) {
            throw new AppError('TAG_CONFLICT');
          }
        }
        if (input.kind !== undefined && input.kind !== tag.kind) {
          const [{ count: workRefCount }, { count: endingVoteCount }, { count: genreVoteCount }] =
            await Promise.all([
              tx.orm.public.WorkTag.where({ tag_id: id }).aggregate((a) => ({ count: a.count() })),
              tx.orm.public.ReaderClassificationSubmission.where({ ending_tag_id: id }).aggregate(
                (a) => ({ count: a.count() }),
              ),
              tx.orm.public.ReaderClassificationSubmissionTag.where({ tag_id: id }).aggregate(
                (a) => ({ count: a.count() }),
              ),
            ]);
          if (workRefCount + endingVoteCount + genreVoteCount > 0) {
            throw new AppError('TAG_KIND_LOCKED');
          }
        }
        await this.resourcesService.swapResourceInTx(
          input.coverId,
          tag.cover_id,
          ResourceType.Cover,
          tx,
          now,
        );
        await tx.orm.public.Tag.where({ id }).updateFirst({
          name: input.name,
          kind: input.kind,
          cover_id: input.coverId,
        });
      });
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new AppError('TAG_CONFLICT', undefined, { cause: error });
      }
      throw error;
    }
  }

  /** 事务内按 id 升序锁目标 Work 行以对齐全站写锁序，并通过 WorksService 同步公开更新时间。 */
  async syncWorks(
    tagId: number,
    bindings: Array<AdminTagWorkBinding>,
  ): Promise<AdminTagSyncWorksOutput> {
    const deduplicated = new Map<number, boolean>();
    for (const binding of bindings) {
      deduplicated.set(binding.workId, binding.bound);
    }
    const sortedWorkIds = [...deduplicated.keys()].toSorted((left, right) => left - right);
    if (sortedWorkIds.length === 0) {
      const tag = await this.findActiveById(tagId);
      if (!tag) {
        throw new AppError('TAG_NOT_FOUND');
      }
      return { added: 0, removed: 0 };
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

    return this.db.transaction(async (tx) => {
      const lockedWorks = await tx.orm.public.Work.with(notDeleted)
        .where((w) => w.id.in(sortedWorkIds))
        .orderBy((w) => w.id.asc())
        .select('id')
        .forNoKeyUpdate()
        .all();
      const tag = await this.findActiveById(tagId, tx);
      if (!tag) {
        throw new AppError('TAG_NOT_FOUND');
      }
      if (lockedWorks.length !== sortedWorkIds.length) {
        throw new AppError('BAD_REQUEST', '存在无效或已删除的作品 ID');
      }

      const existingBindings = await tx.orm.public.WorkTag.where((wt) =>
        and(wt.tag_id.eq(tagId), wt.work_id.in(sortedWorkIds)),
      )
        .select('work_id')
        .all();
      const existingWorkIdSet = new Set(existingBindings.map((row) => row.work_id));

      if (tag.kind === TagKind.Ending && bindWorkIds.length > 0) {
        await tx.orm.public.WorkTag.where((wt) =>
          and(
            wt.work_id.in(bindWorkIds),
            wt.tag_id.neq(tagId),
            wt.tag.some({ kind: TagKind.Ending }),
          ),
        ).deleteAndCount();
      }
      const added =
        bindWorkIds.length > 0
          ? await tx.orm.public.WorkTag.createAndCount(
              bindWorkIds.map((workId) => ({ work_id: workId, tag_id: tagId })),
              { onConflict: 'skip' },
            )
          : 0;
      const removed =
        unbindWorkIds.length > 0
          ? await tx.orm.public.WorkTag.where((wt) =>
              and(wt.tag_id.eq(tagId), wt.work_id.in(unbindWorkIds)),
            ).deleteAndCount()
          : 0;

      const changedWorkIds = [
        ...bindWorkIds.filter((workId) => !existingWorkIdSet.has(workId)),
        ...unbindWorkIds.filter((workId) => existingWorkIdSet.has(workId)),
      ];
      if (changedWorkIds.length > 0) {
        await this.worksService.touchPublishedWorksUpdatedAtInTx(changedWorkIds, tx);
      }
      return { added, removed };
    });
  }

  async delete(id: number): Promise<void> {
    const now = new Date();
    await this.db.transaction(async (tx) => {
      // FOR UPDATE 与 WorkTag 外键 FOR KEY SHARE 互斥，保障 TAG_IN_USE 并发不变量。
      const tag = await tx.orm.public.Tag.where({ id }).with(notDeleted).forUpdate().first();
      if (!tag) {
        throw new AppError('TAG_NOT_FOUND');
      }
      const { count: bindCount } = await tx.orm.public.WorkTag.where((wt) =>
        and(wt.tag_id.eq(id), wt.work.some({ deleted_at: null })),
      ).aggregate((a) => ({ count: a.count() }));
      if (bindCount > 0) {
        throw new AppError('TAG_IN_USE');
      }
      await tx.orm.public.Tag.where({ id }).updateFirst({
        deleted_at: now,
        cover_id: null,
      });
      await this.resourcesService.releaseInTx([tag.cover_id], tx, now);
    });
  }

  async findActiveTagsByIds(ids: Array<number>): Promise<Array<Scalars<Models.public_Tag>>> {
    if (ids.length === 0) return [];
    return this.db.orm.public.Tag.with(notDeleted)
      .where((t) => t.id.in(ids))
      .all();
  }

  private async findActiveById(
    id: number,
    tx?: DbTransactionClient,
  ): Promise<Scalars<Models.public_Tag> | null> {
    const client = tx ?? this.db;
    return client.orm.public.Tag.where({ id }).with(notDeleted).first();
  }

  async listEndingTagsForSummary(
    extraIds: Array<number> = [],
  ): Promise<Array<Scalars<Models.public_Tag>>> {
    const collection =
      extraIds.length > 0
        ? this.db.orm.public.Tag.where((t) =>
            or(and(t.deleted_at.isNull(), t.kind.eq(TagKind.Ending)), t.id.in(extraIds)),
          )
        : this.db.orm.public.Tag.with(notDeleted).where({ kind: TagKind.Ending });
    return collection.orderBy((t) => t.id.asc()).all();
  }

  async hasCompleteActiveEndingTags(): Promise<boolean> {
    const { count } = await this.db.orm.public.Tag.with(notDeleted)
      .where({ kind: TagKind.Ending })
      .aggregate((a) => ({ count: a.count() }));
    return count >= MIN_COMPLETE_ENDING_TAGS;
  }

  private async findActiveByNameInsensitive(
    name: string,
    tx?: DbTransactionClient,
  ): Promise<Scalars<Models.public_Tag> | null> {
    const client = tx ?? this.db;
    return client.orm.public.Tag.with(notDeleted)
      .where((t) => t.name.ilike(escapeLikePattern(name)))
      .first();
  }
}
