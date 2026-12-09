import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { Public } from '#infra/security/auth.decorators.ts';
import { publicContract } from '@moelian/contracts/public';

import { SitemapService } from './sitemap.service.ts';

@Controller()
@Public()
export class PublicSitemapController {
  constructor(private readonly sitemapService: SitemapService) {}

  @Implement(publicContract.sitemap.get)
  get() {
    return implement(publicContract.sitemap.get).handler(() =>
      this.sitemapService.getPublicSitemap(),
    );
  }
}
