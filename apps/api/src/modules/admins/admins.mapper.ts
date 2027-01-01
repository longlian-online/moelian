import { Injectable } from '@nestjs/common';

import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import type { AdminListItem } from '@moelian/contracts/admin';
import type { Models, Shape } from '@moelian/db';

export type AdminWithAvatar = Shape<Models.public_Admin, { '+': 'avatar' }>;

@Injectable()
export class AdminsMapper {
  constructor(private readonly resourceUrlService: ResourceUrlService) {}

  toAdminListItem(admin: AdminWithAvatar): AdminListItem {
    return {
      id: admin.id,
      username: admin.username,
      nickname: admin.nickname,
      status: admin.status,
      avatarUrl: this.resourceUrlService.resolveOptionalUrl(admin.avatar, 'avatar_sm'),
      createdAt: admin.created_at.toISOString(),
      updatedAt: admin.updated_at.toISOString(),
    };
  }
}
