import { Injectable } from '@nestjs/common';

import type { AdminUserListItem } from '@moelian/contracts/admin';
import { ResourceType } from '@moelian/contracts/common';

import { ResourceUrlService } from '../resources/resource-url.service.ts';
import type { UserWithAvatar } from './users.repository.ts';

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
