import { Module } from '@nestjs/common';

import { VerificationStoreService } from './verification-store.service.ts';
import { VerificationService } from './verification.service.ts';

@Module({
  providers: [VerificationStoreService, VerificationService],
  exports: [VerificationService],
})
export class VerificationModule {}
