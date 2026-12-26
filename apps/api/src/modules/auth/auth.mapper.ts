import { Injectable } from '@nestjs/common';

import type { AdminWithAvatar } from '#modules/admins/admins.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import type { AuthAdmin as AuthAdminDto } from '@moelian/contracts/auth';

@Injectable()
export class AuthMapper {
  constructor(private readonly resourceUrlService: ResourceUrlService) {}

  toAuthAdmin(admin: AdminWithAvatar): AuthAdminDto {
    return {
      id: admin.id,
      username: admin.username,
      nickname: admin.nickname,
      avatarUrl: this.resourceUrlService.resolveOptionalUrl(admin.avatar, 'avatar_sm'),
    };
  }
}
