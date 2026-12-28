import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import type { PublicSitemapOutput } from '@moelian/contracts/public';
import type { DbClient } from '@moelian/db';
import { PublishStatus } from '@moelian/db';

@Injectable()
export class SitemapService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly resourceUrlService: ResourceUrlService,
  ) {}

  async getPublicSitemap(): Promise<PublicSitemapOutput> {
    const [works, tags] = await Promise.all([
      this.db.work.findMany({
        where: { status: PublishStatus.Published, deleted_at: null, submitter_id: null },
        select: {
          id: true,
          content_type: true,
          updated_at: true,
          cover: { select: { key: true } },
        },
        orderBy: [{ updated_at: 'desc' }, { id: 'asc' }],
      }),
      this.db.tag.findMany({
        where: {
          deleted_at: null,
          workTags: {
            some: {
              work: { status: PublishStatus.Published, deleted_at: null, submitter_id: null },
            },
          },
        },
        select: { id: true, updated_at: true },
        orderBy: [{ updated_at: 'desc' }, { id: 'asc' }],
      }),
    ]);

    return {
      works: works.map((work) => ({
        id: work.id,
        contentType: work.content_type,
        updatedAt: work.updated_at.toISOString(),
        coverUrl: this.resourceUrlService.resolveOptionalUrl(work.cover, 'cover_share'),
      })),
      tags: tags.map((tag) => ({
        id: tag.id,
        updatedAt: tag.updated_at.toISOString(),
      })),
    };
  }
}
