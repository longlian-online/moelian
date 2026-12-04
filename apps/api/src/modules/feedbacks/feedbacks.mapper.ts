import { Injectable } from '@nestjs/common';

import type { AdminFeedbackListOutput } from '@moelian/contracts/admin';
import type { Prisma } from '@moelian/db';

export const FEEDBACK_LIST_SELECT = {
  id: true,
  content: true,
  contact: true,
  created_at: true,
} satisfies Prisma.FeedbackSelect;

type FeedbackListRow = Prisma.FeedbackGetPayload<{ select: typeof FEEDBACK_LIST_SELECT }>;

@Injectable()
export class FeedbacksMapper {
  toAdminListOutput(rows: ReadonlyArray<FeedbackListRow>, total: number): AdminFeedbackListOutput {
    return {
      total,
      items: rows.map((row) => ({
        id: row.id,
        content: row.content,
        contact: row.contact,
        createdAt: row.created_at.toISOString(),
      })),
    };
  }
}
