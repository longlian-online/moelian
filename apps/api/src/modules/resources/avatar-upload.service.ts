import { Inject, Injectable } from '@nestjs/common';
import { uuidv7 } from 'uuidv7';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { UPLOAD_STORAGE_ORCHESTRATOR } from '#infra/storage/storage.tokens.ts';
import type { DbClient } from '@moelian/db';
import { ResourceStatus, ResourceType } from '@moelian/db';
import type { UploadStorageOrchestrator } from '@moelian/upload-engine/server';

import { renderAvatar } from './avatar.helper.ts';

export interface PreparedAvatar {
  id: number;
  key: string;
  pendingResourceId: number | null;
}

@Injectable()
export class AvatarUploadService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly storage: ObjectStorageService,
    @Inject(UPLOAD_STORAGE_ORCHESTRATOR) private readonly orchestrator: UploadStorageOrchestrator,
  ) {}

  async prepareAvatar(creatorId: number, resourceId: number): Promise<PreparedAvatar> {
    const resource = await this.db.resource.findFirst({
      where: {
        id: resourceId,
        creator_id: creatorId,
        type: ResourceType.Avatar,
        cleanup_claimed_at: null,
        status: { in: [ResourceStatus.Pending, ResourceStatus.Active] },
      },
    });
    if (!resource) {
      throw new AppError('RESOURCE_INVALID');
    }
    // 重复绑定已生效的当前头像时幂等返回，不重复读写存储。
    if (resource.status === ResourceStatus.Active) {
      return { id: resource.id, key: resource.key, pendingResourceId: null };
    }

    const size = Number(resource.size);
    const check = await this.orchestrator.verifySingleAsset(resource.key, size);
    if (!check.ok) {
      throw new AppError('RESOURCE_NOT_UPLOADED');
    }
    const bytes = await renderAvatar(
      await this.storage.getPresignedReadUrl(resource.key, 60),
      size,
    );
    // 正式对象不签发 PUT 地址；以 Deprecated 预登记确保上传或绑定事务失败时可被清理任务回收。
    const finalResource = await this.db.resource.create({
      data: {
        type: ResourceType.Avatar,
        creator_id: resource.creator_id,
        status: ResourceStatus.Deprecated,
        key: `Avatar/${uuidv7()}.webp`,
        size: BigInt(bytes.length),
      },
    });
    await this.storage.putObject(finalResource.key, bytes, 'image/webp');
    return { id: finalResource.id, key: finalResource.key, pendingResourceId: resource.id };
  }
}
