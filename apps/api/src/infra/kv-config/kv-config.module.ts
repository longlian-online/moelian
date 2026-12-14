import { Global, Module } from '@nestjs/common';

import { KvConfigService } from './kv-config.service.ts';

@Global()
@Module({
  providers: [KvConfigService],
  exports: [KvConfigService],
})
export class KvConfigModule {}
