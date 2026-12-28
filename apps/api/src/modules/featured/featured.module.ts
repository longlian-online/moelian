import { Module } from '@nestjs/common';

import { AdminsModule } from '#modules/admins/admins.module.ts';
import { AppConfigsModule } from '#modules/app-configs/app-configs.module.ts';
import { WorksModule } from '#modules/works/works.module.ts';

import { AdminFeaturedController } from './admin-featured.controller.ts';
import { FeaturedService } from './featured.service.ts';
import { PublicFeaturedController } from './public-featured.controller.ts';

@Module({
  imports: [AppConfigsModule, WorksModule, AdminsModule],
  controllers: [PublicFeaturedController, AdminFeaturedController],
  providers: [FeaturedService],
  exports: [FeaturedService],
})
export class FeaturedModule {}
