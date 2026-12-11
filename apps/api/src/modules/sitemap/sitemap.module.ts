import { Module } from '@nestjs/common';

import { PublicSitemapController } from './public-sitemap.controller.ts';
import { SitemapService } from './sitemap.service.ts';

@Module({
  controllers: [PublicSitemapController],
  providers: [SitemapService],
  exports: [SitemapService],
})
export class SitemapModule {}
