import { Injectable } from '@nestjs/common';

import type { AdminFeedbackListOutput } from '@moelian/contracts/admin';
import type { Models, Shape } from '@moelian/db';

type FeedbackListRow = Shape<
  Models.public_Feedback,
  { '+': 'id' | 'content' | 'contact' | 'created_at' }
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
