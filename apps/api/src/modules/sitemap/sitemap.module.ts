import { Module } from '@nestjs/common';

import { ResourcesModule } from '#modules/resources/resources.module.ts';

import { PublicSitemapController } from './public-sitemap.controller.ts';
import { SitemapService } from './sitemap.service.ts';

@Module({
  imports: [ResourcesModule],
  controllers: [PublicSitemapController],
  providers: [SitemapService],
  exports: [SitemapService],
})
export class SitemapModule {}
