import { Inject, Injectable } from '@nestjs/common';

import type {
  ContentType,
  DbClient,
  DbTransactionClient,
  Resource,
  ResourceType,
  Status,
} from '@moelian/db';
import { Status as DbStatus } from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';

export interface CreateResourceRecordInput {
  readonly type: ResourceType;
  readonly key: string;
  readonly name: string;
  readonly ext: string;
  readonly size: number;
  readonly status?: Status;
}

@Injectable()
export class ResourcesRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async create(data: CreateResourceRecordInput, tx?: DbTransactionClient): Promise<Resource> {
    const client = tx ?? this.db;
    return client.resource.create({
      data: {
        type: data.type,
        key: data.key,
        name: data.name,
        ext: data.ext,
        size: data.size,
        ...(data.status !== undefined ? { status: data.status } : {}),
      },
    });
  }

  async findById(id: number, status?: Status, tx?: DbTransactionClient): Promise<Resource | null> {
    const client = tx ?? this.db;
    return client.resource.findFirst({
      where: {
        id,
        ...(status !== undefined ? { status } : {}),
      },
    });
  }

  async enableById(id: number, tx?: DbTransactionClient): Promise<void> {
    const client = tx ?? this.db;
    await client.resource.update({
      where: { id },
      data: { status: DbStatus.Enable },
    });
  }

  async disableByIds(
    ids: ReadonlyArray<number>,
    tx?: DbTransactionClient,
    touchUpdatedAt?: Date,
  ): Promise<void> {
    if (ids.length === 0) return;
    const client = tx ?? this.db;
    await client.resource.updateMany({
      where: { id: { in: [...ids] } },
      data: {
        status: DbStatus.Disable,
        ...(touchUpdatedAt !== undefined ? { updated_at: touchUpdatedAt } : {}),
      },
    });
  }

  async createProductCandidate(
    contentType: ContentType,
    prefix: string,
    size: number,
  ): Promise<number> {
    const resource = await this.create({
      type: contentType === 'Manga' ? 'ExtractManga' : 'ExtractNovel',
      key: prefix,
      name: prefix,
      ext: '',
      size,
      status: DbStatus.Disable,
    });
    return resource.id;
  }

  async touchProductCandidate(id: number, now: Date): Promise<boolean> {
    const result = await this.db.resource.updateMany({
      where: { id, status: DbStatus.Disable, cleanup_claimed_at: null },
      data: { updated_at: now },
    });
    return result.count === 1;
  }

  async findPendingProductCandidate(
    id: number,
    tx?: DbTransactionClient,
  ): Promise<Resource | null> {
    const client = tx ?? this.db;
    return client.resource.findFirst({
      where: { id, status: DbStatus.Disable, cleanup_claimed_at: null },
    });
  }

  async activateProductCandidate(id: number, tx?: DbTransactionClient): Promise<boolean> {
    const client = tx ?? this.db;
    const result = await client.resource.updateMany({
      where: { id, status: DbStatus.Disable, cleanup_claimed_at: null },
      data: { status: DbStatus.Enable },
    });
    return result.count === 1;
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
