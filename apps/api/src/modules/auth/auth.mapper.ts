import { Injectable } from '@nestjs/common';

import type { AuthUser as AuthUserDto } from '@moelian/contracts/auth';
import { ResourceType } from '@moelian/contracts/common';

import { CosService } from '../../infra/cos/cos.service.ts';
import type { UserWithAvatar } from '../users/users.repository.ts';

@Injectable()
export class AuthMapper {
  constructor(private readonly cos: CosService) {}

  toAuthUser(user: UserWithAvatar): AuthUserDto {
    const avatarUrl = this.cos.getPublicReadUrl(
      user.Avatar?.key ?? `Default/${ResourceType.Avatar}`,
    );
    return {
      id: user.id,
      username: user.username,
      nickname: user.nickname,
      role: user.role,
      avatarUrl,
    };
  }
}
