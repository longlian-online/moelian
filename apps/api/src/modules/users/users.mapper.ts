import { Injectable } from '@nestjs/common';

import type {
  UserProfile,
  UserRegistrationCheckBody,
  UserRegistrationConflicts,
} from '@moelian/contracts/user';
import type { User } from '@moelian/db';

import type { UserProfileRow } from './users.repository.ts';

@Injectable()
export class UsersMapper {
  toProfile(user: UserProfileRow): UserProfile {
    return {
      id: user.id,
      username: user.username,
    };
  }

  toRegistrationConflicts(
    rows: Array<Pick<User, 'username' | 'email'>>,
    input: UserRegistrationCheckBody,
  ): UserRegistrationConflicts {
    return {
      username: rows.some((user) => user.username === input.username),
      email: rows.some((user) => user.email === input.email),
    };
  }
}
