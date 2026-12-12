import { Injectable } from '@nestjs/common';

import type { UserAuthResponse, UserProfile } from '@moelian/contracts/user';

import { USER_ACCESS_TTL_SECONDS } from './sessions.constants.ts';

@Injectable()
export class SessionsMapper {
  toUserAuthResponse(
    { id, username }: UserProfile,
    expiresIn = USER_ACCESS_TTL_SECONDS,
  ): UserAuthResponse {
    return { expiresIn, user: { id, username } };
  }
}
