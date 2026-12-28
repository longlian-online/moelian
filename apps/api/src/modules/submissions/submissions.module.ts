import { Module } from '@nestjs/common';

import { ChaptersModule } from '#modules/chapters/chapters.module.ts';
import { ResourcesModule } from '#modules/resources/resources.module.ts';
import { UsersModule } from '#modules/users/users.module.ts';
import { WorksModule } from '#modules/works/works.module.ts';

import { AdminSubmissionsController } from './admin-submissions.controller.ts';
import { SubmissionMediaService } from './submission-media.service.ts';
import { SubmissionQueryService } from './submission-query.service.ts';
import { SubmissionReviewService } from './submission-review.service.ts';
import { SubmissionUploadService } from './submission-upload.service.ts';
import { UserSubmissionsController } from './submissions.controller.ts';
import { SubmissionsService } from './submissions.service.ts';

@Module({
  imports: [UsersModule, ResourcesModule, WorksModule, ChaptersModule],
  controllers: [UserSubmissionsController, AdminSubmissionsController],
  providers: [
    SubmissionMediaService,
    SubmissionQueryService,
    SubmissionReviewService,
    SubmissionUploadService,
    SubmissionsService,
  ],
})
export class SubmissionsModule {}
