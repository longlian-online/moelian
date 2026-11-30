import { Injectable } from '@nestjs/common';

import type { AdminUserListItem } from '@moelian/contracts/admin';
import { ResourceType } from '@moelian/contracts/common';

import { CosService } from '../../infra/cos/cos.service.ts';
import type { UserWithAvatar } from './users.repository.ts';

@Injectable()
export class UsersMapper {
  constructor(private readonly cos: CosService) {}

  resolveAvatarUrl(avatarKey: string | null | undefined): string {
    return this.cos.getPublicReadUrl(avatarKey ?? `Default/${ResourceType.Avatar}`);
  }

  toAdminListItem(user: UserWithAvatar): AdminUserListItem {
    return {
      id: user.id,
      username: user.username,
      nickname: user.nickname,
      role: user.role,
      status: user.status,
      avatarUrl: this.resolveAvatarUrl(user.Avatar?.key),
      createdAt: user.created_at.toISOString(),
    };
  }
}
