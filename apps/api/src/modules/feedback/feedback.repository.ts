import { Inject, Injectable } from '@nestjs/common';

import type { DbClient } from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';

export interface FeedbackRow {
  readonly id: number;
  readonly content: string;
  readonly contact: string | null;
  readonly created_at: Date;
}

@Injectable()
export class FeedbackRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async create(data: { readonly content: string; readonly contact?: string }): Promise<void> {
    await this.db.feedback.create({
      data: {
        content: data.content,
        contact: data.contact,
      },
      select: { id: true },
    });
  }

  async list(
    page: number,
    limit: number,
  ): Promise<{
    readonly items: Array<FeedbackRow>;
    readonly total: number;
  }> {
    const skip = (page - 1) * limit;
    const [total, items] = await this.db.$transaction([
      this.db.feedback.count(),
      this.db.feedback.findMany({
        skip,
        take: limit,
        orderBy: { id: 'desc' },
        select: {
          id: true,
          content: true,
          contact: true,
          created_at: true,
        },
      }),
    ]);

    return { items, total };
  }
}
