import { Controller } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';

import { Public } from '#infra/security/auth.decorators.ts';
import { userContract } from '@moelian/contracts/user';

import { UsersService } from './users.service.ts';

@Public()
@Controller()
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Implement(userContract.checkRegistration)
  checkRegistration() {
    return implement(userContract.checkRegistration).handler(({ input }) =>
      this.usersService.checkRegistration(input.body),
    );
  }

  @Throttle({ default: { limit: 5, ttl: 10 * 60_000 } })
  @Implement(userContract.sendCode)
  sendCode() {
    return implement(userContract.sendCode).handler(({ input }) =>
      this.usersService.sendCode(input.body.email),
    );
  }

  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  @Implement(userContract.register)
  register() {
    return implement(userContract.register).handler(({ input }) =>
      this.usersService.register(input.body),
    );
  }
}
