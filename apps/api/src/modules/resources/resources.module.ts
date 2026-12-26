import { Module } from '@nestjs/common';

import { AdminResourcesController } from './admin-resources.controller.ts';
import { AvatarUploadService } from './avatar-upload.service.ts';
import { ResourceUrlService } from './resource-url.service.ts';
import { ResourcesService } from './resources.service.ts';

@Module({
  controllers: [AdminResourcesController],
  providers: [AvatarUploadService, ResourceUrlService, ResourcesService],
  exports: [AvatarUploadService, ResourcesService, ResourceUrlService],
})
export class ResourcesModule {}
