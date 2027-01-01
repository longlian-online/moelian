import { Injectable } from '@nestjs/common';

import { AppError } from '#infra/errors/app-error.ts';
import type { AdminCuratorSummary } from '#modules/admins/admins.service.ts';
import { AdminsService } from '#modules/admins/admins.service.ts';
import type { AppConfigDetail } from '#modules/app-configs/app-configs.service.ts';
import { AppConfigsService } from '#modules/app-configs/app-configs.service.ts';
import { WorksService } from '#modules/works/works.service.ts';
import type {
  AdminFeaturedItem,
  AdminFeaturedStateOutput,
  AdminFeaturedUpdateBody,
  AdminFeaturedWorkSnapshot,
} from '@moelian/contracts/admin';
import type { FeaturedConfig } from '@moelian/contracts/common';
import { DEFAULT_FEATURED_CONFIG, FeaturedConfigSchema } from '@moelian/contracts/common';
import type { PublicFeaturedItem, PublicFeaturedOutput } from '@moelian/contracts/public';
import { AccountStatus, PublishStatus } from '@moelian/db';

import { FEATURED_CONFIG_KEY } from './featured.constants.ts';

@Injectable()
export class FeaturedService {
  constructor(
    private readonly appConfigs: AppConfigsService,
    private readonly worksService: WorksService,
    private readonly adminsService: AdminsService,
  ) {}

  async listPublic(): Promise<PublicFeaturedOutput> {
    const { value } = await this.appConfigs.get(
      FEATURED_CONFIG_KEY,
      FeaturedConfigSchema,
      DEFAULT_FEATURED_CONFIG,
    );
    if (value.items.length === 0) {
      return { items: [] };
    }

    const workIds = value.items.map((item) => item.workId);
    const curatorIds = value.items.flatMap((item) =>
      item.curatorAdminId !== null ? [item.curatorAdminId] : [],
    );
    const [workMap, firstChapterMap, curatorMap] = await Promise.all([
      this.worksService.listPublicSummariesByIds(workIds),
      this.worksService.listFirstPublishedChapterIds(workIds),
      this.adminsService.findCuratorsByIds(curatorIds),
    ]);

    const items: Array<PublicFeaturedItem> = [];
    for (const slot of value.items) {
      const work = workMap.get(slot.workId);
      if (!work) continue;
      const curator =
        slot.curatorAdminId !== null ? (curatorMap.get(slot.curatorAdminId) ?? null) : null;
      const trimmedHeadline = slot.headline.trim();
      items.push({
        work,
        firstChapterId: firstChapterMap.get(slot.workId) ?? null,
        headline: trimmedHeadline.length > 0 ? trimmedHeadline : null,
        curator: curator ? { nickname: curator.nickname, avatarUrl: curator.avatarUrl } : null,
      });
    }

    return { items };
  }

  private buildAdminState(
    detail: AppConfigDetail<FeaturedConfig>,
    workMap: Map<number, AdminFeaturedWorkSnapshot>,
    curatorMap: Map<number, AdminCuratorSummary>,
  ): AdminFeaturedStateOutput {
    const items: Array<AdminFeaturedItem> = detail.value.items.map((slot) => {
      const curator =
        slot.curatorAdminId !== null ? (curatorMap.get(slot.curatorAdminId) ?? null) : null;
      return {
        workId: slot.workId,
        headline: slot.headline,
        curatorAdminId: slot.curatorAdminId,
        curator: curator ? { nickname: curator.nickname, avatarUrl: curator.avatarUrl } : null,
        work: workMap.get(slot.workId) ?? null,
      };
    });

    return {
      version: detail.version,
      updatedAt: detail.updatedAt ? detail.updatedAt.toISOString() : null,
      operatorNickname: detail.operatorNickname,
      items,
    };
  }

  async getAdminState(): Promise<AdminFeaturedStateOutput> {
    const detail = await this.appConfigs.getDetail(
      FEATURED_CONFIG_KEY,
      FeaturedConfigSchema,
      DEFAULT_FEATURED_CONFIG,
    );
    const workIds = detail.value.items.map((item) => item.workId);
    const curatorIds = detail.value.items.flatMap((item) =>
      item.curatorAdminId !== null ? [item.curatorAdminId] : [],
    );

    const [workMap, curatorMap] = await Promise.all([
      this.worksService.listAdminFeaturedSnapshotsByIds(workIds),
      this.adminsService.findCuratorsByIds(curatorIds),
    ]);

    return this.buildAdminState(detail, workMap, curatorMap);
  }

  async updateAdminState(
    body: AdminFeaturedUpdateBody,
    operatorId: number,
  ): Promise<AdminFeaturedStateOutput> {
    let workMap = new Map<number, AdminFeaturedWorkSnapshot>();
    let curatorMap = new Map<number, AdminCuratorSummary>();

    if (body.items.length > 0) {
      const workIds = body.items.map((item) => item.workId);
      const curatorIds = body.items.flatMap((item) =>
        item.curatorAdminId !== null ? [item.curatorAdminId] : [],
      );
      [workMap, curatorMap] = await Promise.all([
        this.worksService.listAdminFeaturedSnapshotsByIds(workIds),
        this.adminsService.findCuratorsByIds(curatorIds),
      ]);

      for (const slot of body.items) {
        const work = workMap.get(slot.workId);
        if (!work || work.status !== PublishStatus.Published) {
          throw new AppError('BAD_REQUEST', `作品 #${slot.workId} 未上架或不存在，无法加入精选`);
        }
        if (slot.curatorAdminId !== null) {
          const curator = curatorMap.get(slot.curatorAdminId);
          if (!curator || curator.status !== AccountStatus.Active) {
            throw new AppError('BAD_REQUEST', `推荐人账号 #${slot.curatorAdminId} 不存在或已禁用`);
          }
        }
      }
    }

    const detail = await this.appConfigs.set<FeaturedConfig>(
      FEATURED_CONFIG_KEY,
      { schemaVersion: 1, items: body.items },
      {
        schema: FeaturedConfigSchema,
        note: body.note,
        operatorId,
      },
    );

    return this.buildAdminState(detail, workMap, curatorMap);
  }
}
