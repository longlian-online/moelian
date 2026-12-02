import { Module } from '@nestjs/common';

import { AdminResourcesController } from './admin-resources.controller.ts';
import { ResourceUrlService } from './resource-url.service.ts';
import { ResourcesService } from './resources.service.ts';

@Module({
  controllers: [AdminResourcesController],
  providers: [ResourceUrlService, ResourcesService],
  exports: [ResourcesService, ResourceUrlService],
})
export class ResourcesModule {}
