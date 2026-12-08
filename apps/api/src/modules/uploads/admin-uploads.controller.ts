import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { RequiredCurrentAdmin } from '#infra/security/auth.decorators.ts';
import type { AuthAdmin } from '#infra/security/auth.decorators.ts';
import { adminStagingUnitsContract } from '@moelian/contracts/admin';

import { StagingPromoteService } from './staging-promote.service.ts';
import { StagingUnitsService } from './staging-units.service.ts';

@Controller()
export class AdminUploadsController {
  constructor(
    private readonly stagingUnitsService: StagingUnitsService,
    private readonly stagingPromoteService: StagingPromoteService,
  ) {}

  @Implement(adminStagingUnitsContract.create)
  createStagingUnit(@RequiredCurrentAdmin() admin: AuthAdmin) {
    return implement(adminStagingUnitsContract.create).handler(({ input }) =>
      this.stagingUnitsService.create(input.body, admin.id),
    );
  }

  @Implement(adminStagingUnitsContract.list)
  listStagingUnits() {
    return implement(adminStagingUnitsContract.list).handler(({ input }) =>
      this.stagingUnitsService.list(input.query),
    );
  }

  @Implement(adminStagingUnitsContract.get)
  getStagingUnit() {
    return implement(adminStagingUnitsContract.get).handler(({ input }) =>
      this.stagingUnitsService.get(input.params.id),
    );
  }

  @Implement(adminStagingUnitsContract.seal)
  sealStagingUnit() {
    return implement(adminStagingUnitsContract.seal).handler(({ input }) =>
      this.stagingUnitsService.seal(input.params.id),
    );
  }

  @Implement(adminStagingUnitsContract.update)
  updateStagingUnit() {
    return implement(adminStagingUnitsContract.update).handler(({ input }) =>
      this.stagingUnitsService.update(input.params.id, input.body),
    );
  }

  @Implement(adminStagingUnitsContract.presignAppendFiles)
  presignAppendStagingUnitFiles() {
    return implement(adminStagingUnitsContract.presignAppendFiles).handler(({ input }) =>
      this.stagingUnitsService.presignAppendFiles(input.params.id, input.body),
    );
  }

  @Implement(adminStagingUnitsContract.commitAppendFiles)
  commitAppendStagingUnitFiles() {
    return implement(adminStagingUnitsContract.commitAppendFiles).handler(({ input }) =>
      this.stagingUnitsService.commitAppendFiles(input.params.id, input.body),
    );
  }

  @Implement(adminStagingUnitsContract.updateNovelIndex)
  updateStagingUnitNovelIndex() {
    return implement(adminStagingUnitsContract.updateNovelIndex).handler(({ input }) =>
      this.stagingUnitsService.updateNovelIndex(input.params.id, input.body),
    );
  }

  @Implement(adminStagingUnitsContract.promote)
  promoteStagingUnit() {
    return implement(adminStagingUnitsContract.promote).handler(({ input }) =>
      this.stagingPromoteService.promote(input.params.id, input.body),
    );
  }

  @Implement(adminStagingUnitsContract.batchPromote)
  batchPromoteStagingUnits() {
    return implement(adminStagingUnitsContract.batchPromote).handler(({ input }) =>
      this.stagingPromoteService.batchPromote(input.body),
    );
  }

  @Implement(adminStagingUnitsContract.discard)
  discardStagingUnit() {
    return implement(adminStagingUnitsContract.discard).handler(({ input }) =>
      this.stagingUnitsService.discard(input.params.id),
    );
  }
}
