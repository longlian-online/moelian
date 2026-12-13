import { Module } from '@nestjs/common';

import { AdminJobsController } from './admin-jobs.controller.ts';

@Module({
  controllers: [AdminJobsController],
})
export class JobsModule {}
