import { Inject, Injectable } from '@nestjs/common';

import type { DbClient, Resource, ResourceType, Status } from '@moelian/db';
import { Status as DbStatus } from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';

export interface CreateResourceRecordInput {
  readonly type: ResourceType;
  readonly key: string;
  readonly name: string;
  readonly ext: string;
  readonly size: number;
}

@Injectable()
export class ResourcesRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async create(data: CreateResourceRecordInput): Promise<Resource> {
    return this.db.resource.create({
      data: {
        type: data.type,
        key: data.key,
        name: data.name,
        ext: data.ext,
        size: data.size,
      },
    });
  }

  async findById(id: number, status?: Status): Promise<Resource | null> {
    return this.db.resource.findFirst({
      where: {
        id,
        ...(status !== undefined ? { status } : {}),
      },
    });
  }

  async listExpired(cutoff: Date): Promise<Array<Resource>> {
    return this.db.resource.findMany({
      where: {
        status: DbStatus.Disable,
        updated_at: { lt: cutoff },
      },
    });
  }

  /** 抢占与候选产物的续租/启用互斥；更新租期也防止并行清理重复处理。 */
  async claimExpired(id: number, cutoff: Date, now: Date): Promise<boolean> {
    const result = await this.db.resource.updateMany({
      where: {
        id,
        status: DbStatus.Disable,
        updated_at: { lt: cutoff },
      },
      data: {
        cleanup_claimed_at: now,
        updated_at: now,
      },
    });
    return result.count === 1;
  }

  async deleteById(id: number): Promise<void> {
    await this.db.resource.delete({
      where: { id },
    });
  }
}
