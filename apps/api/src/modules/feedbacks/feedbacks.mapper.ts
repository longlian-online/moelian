import { Injectable } from '@nestjs/common';

import type { AdminFeedbackListOutput } from '@moelian/contracts/admin';
import type { Models, Shape } from '@moelian/db';

export const FEEDBACK_LIST_FIELDS = ['id', 'content', 'contact', 'created_at'] as const;

type FeedbackListRow = Shape<
  Models.public_Feedback,
  { '+': (typeof FEEDBACK_LIST_FIELDS)[number] }
>;

@Injectable()
export class FeedbacksMapper {
  toAdminListOutput(rows: Array<FeedbackListRow>, total: number): AdminFeedbackListOutput {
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
