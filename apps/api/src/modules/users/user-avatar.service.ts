import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { AvatarUploadService } from '#modules/resources/avatar-upload.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { AccountStatus, ResourceType } from '@moelian/contracts/common';
import type { UserAvatarUploadBody, UserAvatarUploadOutput } from '@moelian/contracts/user';
import type { DbClient } from '@moelian/db';

@Injectable()
export class UserAvatarService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly uploads: AvatarUploadService,
    private readonly resources: ResourcesService,
    private readonly urls: ResourceUrlService,
  ) {}

  createUpload(
    userId: number,
    { size, ext = 'webp' }: UserAvatarUploadBody,
  ): Promise<UserAvatarUploadOutput> {
    return this.resources.create({ type: ResourceType.Avatar, ext, size }, userId);
  }

  async updateAvatar(userId: number, sessionId: string, resourceId: number): Promise<string> {
    // 图片处理在事务外完成，避免持有用户行锁时等待存储服务。
    const avatar = await this.uploads.prepareAvatar(userId, resourceId);
    const url = this.urls.resolveOptionalUrl(avatar, 'avatar_lg');
    if (!url) {
      throw new AppError('RESOURCE_INVALID');
    }
    await this.db.transaction(async (tx) => {
      // 并发替换须持锁后读旧头像；唯一写操作改写唯一键 avatar_id，直接 FOR UPDATE OF u 避免中途锁升级。
      const lockPlan = tx.sql.public.User.as('u')
        .innerJoin(tx.sql.public.UserSession.as('s'), (f, fns) => fns.eq(f.s.user_id, f.u.id))
        .select((f) => ({ avatar_id: f.u.avatar_id }))
        .where((f, fns) =>
          fns.and(
            fns.eq(f.u.id, userId),
            fns.eq(f.u.deleted_at, null),
            fns.eq(f.u.status, AccountStatus.Active),
            fns.eq(f.s.id, sessionId),
            fns.eq(f.s.revoked_at, null),
            fns.gt(f.s.expires_at, fns.raw`NOW()`.returns('pg/timestamptz-date@1')),
          ),
        )
        .forUpdate({ of: ['u'] })
        .build();
      const [current] = await tx.query(lockPlan);
      if (!current) {
        throw new AppError('UNAUTHORIZED');
      }
      await this.resources.bindUserResourceInTx(tx, {
        type: ResourceType.Avatar,
        creatorId: userId,
        resourceId: avatar.id,
        pendingResourceId: avatar.pendingResourceId,
        replacedResourceId: current.avatar_id,
      });
      if (current.avatar_id !== avatar.id) {
        await tx.orm.public.User.where({ id: userId }).updateFirst({ avatar_id: avatar.id });
      }
    });
    return url;
  }
}
