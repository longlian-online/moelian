import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { AvatarUploadService } from '#modules/resources/avatar-upload.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { ResourceType } from '@moelian/contracts/common';
import type { UserAvatarUploadBody, UserAvatarUploadOutput } from '@moelian/contracts/user';
import type { DbClient } from '@moelian/db';
import { pgUuidParam } from '@moelian/db';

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
      // 并发替换时必须在获得行锁之后读取旧头像。
      const lockPlan = tx.raw.sql`
        SELECT u."avatar_id"
        FROM "User" u
        JOIN "UserSession" s ON s."user_id" = u."id"
        WHERE u."id" = ${userId}
          AND u."deleted_at" IS NULL
          AND u."status" = 'Active'
          AND s."id" = ${pgUuidParam(sessionId)}
          AND s."revoked_at" IS NULL
          AND s."expires_at" > NOW()
        FOR UPDATE OF u
      `
        .returnsRow({ avatar_id: tx.sql.public.User.columns.avatar_id })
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
