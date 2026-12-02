import { Inject, Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';

import type {
  AdminWorkCreateBody,
  AdminWorkCreateOutput,
  AdminWorkDetail,
  AdminWorkListOutput,
  AdminWorkListQuery,
  AdminWorkPublishAllOutput,
  AdminWorkUpdateBody,
} from '@moelian/contracts/admin';
import type {
  PublicWorkDetail,
  PublicWorkListOutput,
  PublicWorkListQuery,
} from '@moelian/contracts/public';
import type { DbClient, Work } from '@moelian/db';
import { Status } from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';
import { AppError } from '../../infra/errors/app-error.ts';
import { AnalyticsQueryService } from '../analytics/analytics-query.service.ts';
import { ChaptersService } from '../chapters/chapters.service.ts';
import { ResourcesService } from '../resources/resources.service.ts';
import { TagsService } from '../tags/tags.service.ts';
import { WORK_INCLUDE, WorksMapper } from './works.mapper.ts';
import { WorksRepository } from './works.repository.ts';

@Injectable()
export class WorksService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly repository: WorksRepository,
    private readonly mapper: WorksMapper,
    private readonly chaptersService: ChaptersService,
    private readonly resourcesService: ResourcesService,
    private readonly tagsService: TagsService,
    private readonly analyticsQueryService: AnalyticsQueryService,
  ) {}

  async listPublic(query: PublicWorkListQuery): Promise<PublicWorkListOutput> {
    const { items, total } = await this.repository.listForPublic(query);
    if (items.length === 0) {
      return { items: [], total };
    }

    const latestChapters = await this.chaptersService.listLatestVisibleByWorkIds(
      items.map((item) => item.id),
    );
    const chapterByWorkId = new Map(latestChapters.map((chapter) => [chapter.work_id, chapter]));

    return {
      items: items.map((item) => this.mapper.toPublicSummary(item, chapterByWorkId.get(item.id))),
      total,
    };
  }

  async getPublicDetail(id: number): Promise<PublicWorkDetail> {
    const work = await this.db.work.findFirst({
      where: { id, status: Status.Enable, deleted_at: null },
      include: WORK_INCLUDE,
    });
    if (!work) {
      throw new AppError('NOT_FOUND');
    }

    const [latestChapter, chapters] = await Promise.all([
      this.chaptersService.findLatestVisibleByWorkId(work.id),
      this.chaptersService.listVisibleForWorkIndex(work.id),
    ]);

    return this.mapper.toPublicDetail(work, latestChapter, chapters);
  }

  async recommendPublic(workId: number, limit: number): Promise<PublicWorkListOutput> {
    const works = await this.repository.listRecommendationsByTags(workId, limit);
    if (works.length === 0) {
      return { items: [], total: 0 };
    }

    const latestChapters = await this.chaptersService.listLatestVisibleByWorkIds(
      works.map((item) => item.id),
    );
    const chapterByWorkId = new Map(latestChapters.map((chapter) => [chapter.work_id, chapter]));

    const items = works.map((item) =>
      this.mapper.toPublicSummary(item, chapterByWorkId.get(item.id)),
    );
    return { items, total: items.length };
  }

  async listAdmin(query: AdminWorkListQuery): Promise<AdminWorkListOutput> {
    const { items, total } = await this.repository.listForAdmin(query);

    const visits = await this.analyticsQueryService.workVisitCounts(items.map((item) => item.id));
    return {
      items: items.map((item) => this.mapper.toAdminListItem(item, visits.get(item.id))),
      total,
    };
  }

  async getAdminDetail(id: number): Promise<AdminWorkDetail> {
    const work = await this.db.work.findFirst({
      where: { id, deleted_at: null },
      include: WORK_INCLUDE,
    });
    if (!work) {
      throw new AppError('NOT_FOUND');
    }
    const visits = await this.analyticsQueryService.workVisitCounts([id]);
    return this.mapper.toAdminDetail(work, visits.get(id));
  }

  async create(input: AdminWorkCreateBody, creatorId: number): Promise<AdminWorkCreateOutput> {
    if ((await this.countByTitle(input.title)) > 0) {
      throw new AppError('WORK_TITLE_CONFLICT');
    }
    const work = await this.db.work.create({
      data: {
        biz_no: uuidv7(),
        title: input.title,
        type_id: input.typeId ?? null,
        content_type: input.contentType,
        author: input.author,
        group: input.group ?? null,
        description: input.description,
        length_type: input.lengthType,
        creator_id: creatorId,
        status: Status.Disable,
      },
    });
    return {
      id: work.id,
      bizNo: work.biz_no,
    };
  }

  async update(id: number, input: AdminWorkUpdateBody): Promise<void> {
    const work = await this.findActiveById(id);
    if (!work) {
      throw new AppError('NOT_FOUND');
    }
    if (input.title !== work.title && (await this.countByTitle(input.title, id)) > 0) {
      throw new AppError('WORK_TITLE_CONFLICT');
    }
    await this.db.work.update({
      where: { id },
      data: {
        title: input.title,
        ...(input.typeId !== undefined ? { type_id: input.typeId } : {}),
        content_type: input.contentType,
        author: input.author,
        ...(input.group !== undefined ? { group: input.group } : {}),
        description: input.description,
        length_type: input.lengthType,
        serial_status: input.serialStatus,
      },
    });
  }

  async updateCover(id: number, coverId: number): Promise<void> {
    const work = await this.findActiveById(id);
    if (!work) {
      throw new AppError('NOT_FOUND');
    }
    await this.db.$transaction(async (tx) => {
      await tx.work.update({
        where: { id },
        data: { cover_id: coverId },
      });
      await this.resourcesService.swapResourceInTx(coverId, work.cover_id, tx);
    });
  }

  async updateStatus(id: number, status: Status): Promise<void> {
    const work = await this.findActiveById(id);
    if (!work) {
      throw new AppError('NOT_FOUND');
    }
    await this.db.work.update({
      where: { id },
      data: { status },
    });
  }

  async publishAllChapters(id: number): Promise<AdminWorkPublishAllOutput> {
    return this.chaptersService.publishAllReady(id);
  }

  async updateTags(workId: number, tagIds: ReadonlyArray<number>): Promise<void> {
    const work = await this.findActiveById(workId);
    if (!work) {
      throw new AppError('NOT_FOUND');
    }
    const uniqueTagIds = [...new Set(tagIds)];
    if (uniqueTagIds.length > 0) {
      const validCount = await this.tagsService.countValidTagsByIds(uniqueTagIds);
      if (validCount !== uniqueTagIds.length) {
        throw new AppError('TAG_NOT_FOUND');
      }
    }
    await this.db.$transaction(async (tx) => {
      await tx.workTags.deleteMany({
        where: { work_id: workId },
      });
      if (uniqueTagIds.length > 0) {
        const now = new Date();
        await tx.workTags.createMany({
          data: uniqueTagIds.map((tagId) => ({
            work_id: workId,
            tag_id: tagId,
            created_at: now,
          })),
          skipDuplicates: true,
        });
      }
    });
  }

  async delete(id: number): Promise<void> {
    const work = await this.findActiveById(id);
    if (!work) {
      throw new AppError('NOT_FOUND');
    }
    if (await this.chaptersService.workHasChapter(id)) {
      throw new AppError('WORK_HAS_CHAPTERS');
    }
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      await tx.work.update({
        where: { id },
        data: { deleted_at: now },
      });
      await this.resourcesService.disableInTx([work.cover_id], tx);
    });
  }

  private async findActiveById(id: number): Promise<Work | null> {
    return this.db.work.findFirst({
      where: { id, deleted_at: null },
    });
  }

  private async countByTitle(title: string, excludeId?: number): Promise<number> {
    return this.db.work.count({
      where: {
        title,
        deleted_at: null,
        ...(excludeId !== undefined ? { id: { not: excludeId } } : {}),
      },
    });
  }
}
