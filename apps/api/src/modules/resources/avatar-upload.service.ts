import { Inject, Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { UPLOAD_STORAGE_ORCHESTRATOR } from '#infra/storage/storage.tokens.ts';
import type { DbClient, Resource } from '@moelian/db';
import { ResourceStatus, ResourceType } from '@moelian/db';
import type { UploadStorageOrchestrator } from '@moelian/upload-engine/server';

import { renderAvatar } from './avatar.helper.ts';

@Injectable()
export class AvatarUploadService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly storage: ObjectStorageService,
    @Inject(UPLOAD_STORAGE_ORCHESTRATOR) private readonly orchestrator: UploadStorageOrchestrator,
  ) {}

  async prepareAvatar(
    creatorId: number,
    resourceId: number,
  ): Promise<Pick<Resource, 'id' | 'key'>> {
    const resource = await this.db.resource.findFirst({
      where: {
        id: resourceId,
        creator_id: creatorId,
        type: ResourceType.Avatar,
        cleanup_claimed_at: null,
        status: { in: [ResourceStatus.Pending, ResourceStatus.Uploaded, ResourceStatus.Active] },
      },
    });
    if (!resource) {
      throw new AppError('RESOURCE_INVALID');
    }
    // 上传成功但资料更新失败时，可以用原 ID 重试，无需再次读写 COS。
    if (resource.status !== ResourceStatus.Pending) {
      return resource;
    }
    const processedAvatar = await this.processUpload(resource);
    return this.finalizeAvatarUpload(resource, processedAvatar);
  }

  private async processUpload(pendingUpload: Resource): Promise<Resource> {
    const size = Number(pendingUpload.size);
    const check = await this.orchestrator.verifySingleAsset(pendingUpload.key, size);
    if (!check.ok) {
      throw new AppError('RESOURCE_NOT_UPLOADED');
    }
    const bytes = await renderAvatar(
      await this.storage.getPresignedReadUrl(pendingUpload.key, 60),
      size,
    );
    // 正式对象不签发 PUT 地址。预先登记清理记录，写入或事务失败时仍能回收。
    const processedAvatar = await this.db.resource.create({
      data: {
        type: ResourceType.Avatar,
        creator_id: pendingUpload.creator_id,
        // 写入保护记录不能被当作待确认的用户上传。
        status: ResourceStatus.Deprecated,
        key: `Avatar/${uuidv7()}.webp`,
        size: BigInt(bytes.length),
      },
    });
    await this.storage.putObject(processedAvatar.key, bytes, 'image/webp');
    return processedAvatar;
  }

  private finalizeAvatarUpload(
    pendingUpload: Resource,
    processedAvatar: Resource,
  ): Promise<Pick<Resource, 'id' | 'key'>> {
    return this.db.$transaction(async (tx) => {
      const scope = {
        type: ResourceType.Avatar,
        creator_id: pendingUpload.creator_id,
        cleanup_claimed_at: null,
      };
      // 转移正式对象的唯一 key，保持前端拿到的资源 ID 不变。
      const guard = await tx.resource.deleteMany({
        where: {
          ...scope,
          status: ResourceStatus.Deprecated,
          id: processedAvatar.id,
          key: processedAvatar.key,
        },
      });
      if (guard.count !== 1) {
        throw new AppError('RESOURCE_INVALID');
      }
      const changed = await tx.resource.updateMany({
        where: {
          ...scope,
          status: ResourceStatus.Pending,
          id: pendingUpload.id,
          key: pendingUpload.key,
        },
        data: {
          key: processedAvatar.key,
          size: processedAvatar.size,
          status: ResourceStatus.Uploaded,
        },
      });
      if (changed.count !== 1) {
        throw new AppError('RESOURCE_INVALID');
      }
      // 原上传地址仍可能有效，临时对象交给清理任务延迟回收。
      await tx.resource.create({
        data: {
          type: pendingUpload.type,
          creator_id: pendingUpload.creator_id,
          key: pendingUpload.key,
          size: pendingUpload.size,
          status: ResourceStatus.Deprecated,
        },
      });
      return { id: pendingUpload.id, key: processedAvatar.key };
    });
  }
}
