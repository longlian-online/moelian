import { Controller } from '@nestjs/common';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { adminContract } from '@moelian/contracts/admin';

import { UsersService } from './users.service.ts';

@Controller()
export class AdminUsersController {
  constructor(private readonly usersService: UsersService) {}

  @Implement(adminContract.users.list)
  list() {
    return implement(adminContract.users.list).handler(({ input }) =>
      this.usersService.listForAdmin(input.query),
    );
  }

  @Implement(adminContract.users.create)
  create() {
    return implement(adminContract.users.create).handler(({ input }) =>
      this.usersService.createForAdmin(input.body),
    );
  }

  @Implement(adminContract.users.updateStatus)
  updateStatus() {
    return implement(adminContract.users.updateStatus).handler(async ({ input }) => {
      await this.usersService.updateStatus(input.params.id, input.body.status);
    });
  }

  @Implement(adminContract.users.resetPassword)
  resetPassword() {
    return implement(adminContract.users.resetPassword).handler(async ({ input }) => {
      const newPassword = await this.usersService.resetPassword(input.params.id);
      return { newPassword };
    });
  }

  @Implement(adminContract.users.delete)
  remove() {
    return implement(adminContract.users.delete).handler(async ({ input }) => {
      await this.usersService.deleteUser(input.params.id);
    });
  }
}
