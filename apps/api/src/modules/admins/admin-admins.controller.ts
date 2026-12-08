import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { RequiredCurrentAdmin } from '#infra/security/auth.decorators.ts';
import type { AuthAdmin } from '#infra/security/auth.decorators.ts';
import { adminContract } from '@moelian/contracts/admin';

import { AdminsService } from './admins.service.ts';

@Controller()
export class AdminAdminsController {
  constructor(private readonly adminsService: AdminsService) {}

  @Implement(adminContract.admins.list)
  list() {
    return implement(adminContract.admins.list).handler(({ input }) =>
      this.adminsService.listForAdmin(input.query),
    );
  }

  @Implement(adminContract.admins.create)
  create() {
    return implement(adminContract.admins.create).handler(({ input }) =>
      this.adminsService.createForAdmin(input.body),
    );
  }

  @Implement(adminContract.admins.update)
  update() {
    return implement(adminContract.admins.update).handler(async ({ input }) => {
      await this.adminsService.updateNickname(input.params.id, input.body.nickname);
    });
  }

  @Implement(adminContract.admins.updateStatus)
  updateStatus(@RequiredCurrentAdmin() actor: AuthAdmin) {
    return implement(adminContract.admins.updateStatus).handler(async ({ input }) => {
      await this.adminsService.updateStatus(input.params.id, input.body.status, actor.id);
    });
  }

  @Implement(adminContract.admins.resetPassword)
  resetPassword(@RequiredCurrentAdmin() actor: AuthAdmin) {
    return implement(adminContract.admins.resetPassword).handler(async ({ input }) => {
      const newPassword = await this.adminsService.resetPassword(input.params.id, actor.id);
      return { newPassword };
    });
  }

  @Implement(adminContract.admins.delete)
  remove(@RequiredCurrentAdmin() actor: AuthAdmin) {
    return implement(adminContract.admins.delete).handler(async ({ input }) => {
      await this.adminsService.deleteAdmin(input.params.id, actor.id);
    });
  }
}
