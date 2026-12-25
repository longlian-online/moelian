import { Injectable } from '@nestjs/common';

import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import type { AdminListItem } from '@moelian/contracts/admin';
import type { Prisma } from '@moelian/db';

export const ADMIN_WITH_AVATAR_INCLUDE = {
  avatar: true,
} satisfies Prisma.AdminInclude;

export type AdminWithAvatar = Prisma.AdminGetPayload<{
  include: typeof ADMIN_WITH_AVATAR_INCLUDE;
}>;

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
