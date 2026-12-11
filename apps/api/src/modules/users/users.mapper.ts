import { Injectable } from '@nestjs/common';

import type { MailMessage } from '#infra/mail/mail.service.ts';
import type {
  UserAuthResponse,
  UserProfile,
  UserRegistrationCheckBody,
  UserRegistrationConflicts,
} from '@moelian/contracts/user';
import type { Prisma, User } from '@moelian/db';

export const USER_PROFILE_SELECT = {
  id: true,
  username: true,
} satisfies Prisma.UserSelect;

export type UserProfileRow = Prisma.UserGetPayload<{
  select: typeof USER_PROFILE_SELECT;
}>;

@Injectable()
export class UsersMapper {
  toProfile(user: UserProfileRow): UserProfile {
    return {
      id: user.id,
      username: user.username,
    };
  }

  toAuthResponse(user: UserProfileRow, token: string): UserAuthResponse {
    return {
      token,
      user: this.toProfile(user),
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

  toVerificationMail(email: string, code: string): MailMessage {
    return {
      to: email,
      subject: 'moelian 注册验证码',
      text: `你的 moelian 注册验证码是 ${code}，10 分钟内有效。请勿将验证码告诉他人。如果不是你发起的注册，请忽略此邮件。`,
    };
  }
}
