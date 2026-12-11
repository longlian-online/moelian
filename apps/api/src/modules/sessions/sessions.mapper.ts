import { Injectable } from '@nestjs/common';

import type { UserAuthResponse, UserProfile } from '@moelian/contracts/user';

import type { ActiveUserSessionRow } from './sessions.repository.ts';

@Injectable()
export class SessionsMapper {
  toUserProfile(session: ActiveUserSessionRow): UserProfile {
    return {
      id: session.user.id,
      username: session.user.username,
    };
  }

  toUserAuthResponse(user: UserProfile, token: string): UserAuthResponse {
    return {
      token,
      user,
    };
  }
}
