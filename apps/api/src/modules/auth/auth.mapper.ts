import { Injectable } from '@nestjs/common';

import type { AuthUser as AuthUserDto } from '@moelian/contracts/auth';
import { ResourceType } from '@moelian/contracts/common';

import { ResourceUrlService } from '../resources/resource-url.service.ts';
import type { UserWithAvatar } from '../users/users.repository.ts';

@Injectable()
export class AuthMapper {
  constructor(private readonly resourceUrlService: ResourceUrlService) {}

  toAuthUser(user: UserWithAvatar): AuthUserDto {
    return {
      id: user.id,
      username: user.username,
      nickname: user.nickname,
      role: user.role,
      avatarUrl: this.resourceUrlService.resolveUrl(user.Avatar, ResourceType.Avatar),
    };
  }
}
