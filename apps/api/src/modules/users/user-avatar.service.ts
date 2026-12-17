import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { AvatarUploadService } from '#modules/resources/avatar-upload.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import type { UserAvatarUploadOutput } from '@moelian/contracts/user';
import { ResourceType } from '@moelian/db';
import type { DbClient, User } from '@moelian/db';

@Injectable()
export class UserAvatarService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly uploads: AvatarUploadService,
    private readonly resources: ResourcesService,
    private readonly urls: ResourceUrlService,
  ) {}

  createUpload(userId: number, size: number): Promise<UserAvatarUploadOutput> {
    return this.resources.create({ type: ResourceType.Avatar, ext: 'webp', size }, userId);
  }

  async updateAvatar(
    userId: number,
    sessionId: string,
    resourceId: number | null,
  ): Promise<string | null> {
    // 图片处理在事务外完成，避免持有用户行锁时等待存储服务。
    const avatar =
      resourceId === null ? null : await this.uploads.prepareAvatar(userId, resourceId);
    const nextResourceId = avatar?.id ?? null;
    const url = this.urls.resolveOptionalUrl(avatar);
    await this.db.$transaction(async (tx) => {
      // 并发替换时必须在获得行锁之后读取旧头像。
      const [current] = await tx.$queryRaw<Array<Pick<User, 'avatar_id'>>>`
        SELECT u.avatar_id
        FROM "User" u
        JOIN "UserSession" s ON s.user_id = u.id
        WHERE u.id = ${userId}
          AND u.deleted_at IS NULL
          AND u.status = 'Active'
          AND s.id = ${sessionId}::uuid
          AND s.revoked_at IS NULL
          AND s.expires_at > NOW()
        FOR UPDATE OF u
      `;
      if (!current) {
        throw new AppError('UNAUTHORIZED');
      }
      await this.resources.bindUserResourceInTx(tx, {
        type: ResourceType.Avatar,
        creatorId: userId,
        resourceId: nextResourceId,
        pendingResourceId: avatar?.pendingResourceId ?? null,
        replacedResourceId: current.avatar_id,
      });
      if (current.avatar_id !== nextResourceId) {
        await tx.user.update({ where: { id: userId }, data: { avatar_id: nextResourceId } });
      }
    });
    return url;
  }
}
