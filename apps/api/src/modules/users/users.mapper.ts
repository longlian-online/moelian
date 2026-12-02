import { Injectable } from '@nestjs/common';

import type { AdminUserListItem } from '@moelian/contracts/admin';
import { ResourceType } from '@moelian/contracts/common';
import type { Prisma } from '@moelian/db';

import { ResourceUrlService } from '../resources/resource-url.service.ts';

export const USER_WITH_AVATAR_INCLUDE = {
  Avatar: true,
} satisfies Prisma.UserInclude;

export type UserWithAvatar = Prisma.UserGetPayload<{
  include: typeof USER_WITH_AVATAR_INCLUDE;
}>;

@Injectable()
export class UsersMapper {
  constructor(private readonly resourceUrlService: ResourceUrlService) {}

  toAdminListItem(user: UserWithAvatar): AdminUserListItem {
    return {
      id: user.id,
      username: user.username,
      nickname: user.nickname,
      role: user.role,
      status: user.status,
      avatarUrl: this.resourceUrlService.resolveUrl(user.Avatar, ResourceType.Avatar),
      createdAt: user.created_at.toISOString(),
    };
  }
}
