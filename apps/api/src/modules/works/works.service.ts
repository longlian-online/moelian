import { Injectable } from '@nestjs/common';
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
import type { Status, Work } from '@moelian/db';

import { AppDomainError } from '../../infra/orpc/domain-error.ts';
import { AnalyticsQueryService } from '../analytics/analytics-query.service.ts';
import { ChaptersService } from '../chapters/chapters.service.ts';
import { ResourcesService } from '../resources/resources.service.ts';
import { TagsService } from '../tags/tags.service.ts';
import { WorksMapper } from './works.mapper.ts';
import { WorksRepository } from './works.repository.ts';

@Injectable()
export class WorksService {
  constructor(
    private readonly repository: WorksRepository,
    private readonly mapper: WorksMapper,
    private readonly chaptersService: ChaptersService,
    private readonly resourcesService: ResourcesService,
    private readonly tagsService: TagsService,
    private readonly analyticsQueryService: AnalyticsQueryService,
  ) {}

  async listPublic(query: PublicWorkListQuery): Promise<PublicWorkListOutput> {
    const { items, total } = await this.repository.listForPublic({
      contentType: query.contentType,
      page: query.page,
      limit: query.limit,
      key: query.key,
      tags: query.tags,
      tagMatchMode: query.tagMatchMode,
      sortType: query.sortType,
    });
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
    const work = await this.repository.findPublishedWithCoverAndTags(id);
    if (!work) {
      throw new AppDomainError('NOT_FOUND');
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
    const { items, total } = await this.repository.listForAdmin({
      id: query.id,
      contentType: query.contentType,
      lengthType: query.lengthType,
      status: query.status,
      typeId: query.typeId,
      serialStatus: query.serialStatus,
      author: query.author,
      title: query.title,
      tags: query.tags,
      boundToTagId: query.boundToTagId,
      boundToTag: query.boundToTag,
      sortBy: query.sortBy,
      sortOrder: query.sortOrder,
      page: query.page,
      limit: query.limit,
    });

    const visits = await this.analyticsQueryService.workVisitCounts(items.map((item) => item.id));
    return {
      items: items.map((item) => this.mapper.toAdminListItem(item, visits.get(item.id))),
      total,
    };
  }

  async getAdminDetail(id: number): Promise<AdminWorkDetail> {
    const work = await this.repository.findActiveWithCoverAndTags(id);
    if (!work) {
      throw new AppDomainError('NOT_FOUND');
    }
    const visits = await this.analyticsQueryService.workVisitCounts([id]);
    return this.mapper.toAdminDetail(work, visits.get(id));
  }

  async create(input: AdminWorkCreateBody, creatorId: number): Promise<AdminWorkCreateOutput> {
    if ((await this.repository.countByTitle(input.title)) > 0) {
      throw new AppDomainError('WORK_TITLE_CONFLICT');
    }
    const work = await this.repository.create({
      bizNo: uuidv7(),
      title: input.title,
      typeId: input.typeId,
      contentType: input.contentType,
      author: input.author,
      group: input.group,
      description: input.description,
      lengthType: input.lengthType,
      creatorId,
    });
    return {
      id: work.id,
      bizNo: work.biz_no,
    };
  }

  async update(id: number, input: AdminWorkUpdateBody): Promise<void> {
    const work = await this.repository.findActiveById(id);
    if (!work) {
      throw new AppDomainError('NOT_FOUND');
    }
    if (input.title !== work.title && (await this.repository.countByTitle(input.title, id)) > 0) {
      throw new AppDomainError('WORK_TITLE_CONFLICT');
    }
    await this.repository.updateById(id, {
      title: input.title,
      typeId: input.typeId,
      contentType: input.contentType,
      author: input.author,
      group: input.group,
      description: input.description,
      lengthType: input.lengthType,
      serialStatus: input.serialStatus,
    });
  }

  async updateCover(id: number, coverId: number): Promise<void> {
    const work = await this.repository.findActiveById(id);
    if (!work) {
      throw new AppDomainError('NOT_FOUND');
    }
    await this.repository.runTransaction(async (tx) => {
      await this.repository.updateCoverId(id, coverId, tx);
      await this.resourcesService.swapResourceInTx(coverId, work.cover_id, tx);
    });
  }

  async updateStatus(id: number, status: Status): Promise<void> {
    const work = await this.repository.findActiveById(id);
    if (!work) {
      throw new AppDomainError('NOT_FOUND');
    }
    await this.repository.updateStatus(id, status);
  }

  async publishAllChapters(id: number): Promise<AdminWorkPublishAllOutput> {
    return this.chaptersService.publishAllReady(id);
  }

  /**
   * 修正 v1 Bug：作品不存在时返回 NOT_FOUND（404），不再误抛 TAG_NOT_EXISTS；
   * 标签校验通过 TagsService 统一检查，存在缺失或已删除标签时返回 TAG_NOT_FOUND（404）。
   */
  async updateTags(workId: number, tagIds: ReadonlyArray<number>): Promise<void> {
    const work = await this.repository.findActiveById(workId);
    if (!work) {
      throw new AppDomainError('NOT_FOUND');
    }
    const uniqueTagIds = [...new Set(tagIds)];
    if (uniqueTagIds.length > 0) {
      const validCount = await this.tagsService.countValidTagsByIds(uniqueTagIds);
      if (validCount !== uniqueTagIds.length) {
        throw new AppDomainError('TAG_NOT_FOUND');
      }
    }
    await this.repository.replaceWorkTags(workId, uniqueTagIds);
  }

  async delete(id: number): Promise<void> {
    const work = await this.repository.findActiveById(id);
    if (!work) {
      throw new AppDomainError('NOT_FOUND');
    }
    if (await this.chaptersService.workHasChapter(id)) {
      throw new AppDomainError('WORK_HAS_CHAPTERS');
    }
    const now = new Date();
    await this.repository.runTransaction(async (tx) => {
      await this.repository.softDelete(id, now, tx);
      await this.resourcesService.disableInTx([work.cover_id], tx);
    });
  }

  async findActiveById(id: number): Promise<Work | null> {
    return this.repository.findActiveById(id);
  }
}
