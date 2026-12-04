import { Injectable } from '@nestjs/common';

import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import type { UserWithAvatar } from '#modules/users/users.service.ts';
import type { AuthUser as AuthUserDto } from '@moelian/contracts/auth';
import { ResourceType } from '@moelian/contracts/common';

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
