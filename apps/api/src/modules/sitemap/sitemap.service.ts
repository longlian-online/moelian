import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { PublishStatus } from '@moelian/contracts/common';
import type { PublicSitemapOutput } from '@moelian/contracts/public';
import type { DbClient } from '@moelian/db';
import { notDeleted } from '@moelian/db';

@Injectable()
export class SitemapService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly resourceUrlService: ResourceUrlService,
  ) {}

  async getPublicSitemap(): Promise<PublicSitemapOutput> {
    const [works, tags] = await Promise.all([
      this.db.orm.public.Work.where({ status: PublishStatus.Published })
        .with(notDeleted)
        .select('id', 'content_type', 'updated_at')
        .include('cover', (cover) => cover.select('key'))
        .orderBy([(w) => w.updated_at.desc(), (w) => w.id.asc()])
        .all(),
      this.db.orm.public.Tag.with(notDeleted)
        .where((tag) =>
          tag.workTags.some((wt) =>
            wt.work.some({ status: PublishStatus.Published, deleted_at: null }),
          ),
        )
        .select('id', 'updated_at')
        .orderBy([(t) => t.updated_at.desc(), (t) => t.id.asc()])
        .all(),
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
