import { Global, Module } from '@nestjs/common';

import { JobRegistryService } from './job-registry.service.ts';
import { JobRunnerService } from './job-runner.service.ts';

@Global()
@Module({
  providers: [JobRegistryService, JobRunnerService],
  exports: [JobRegistryService, JobRunnerService],
})
export class SchedulerModule {}
