import { Global, Module } from '@nestjs/common';

import { CosService } from './cos.service.ts';

@Global()
@Module({
  providers: [CosService],
  exports: [CosService],
})
export class CosModule {}
