import { Injectable } from '@nestjs/common';

import type { AdminFeedbackListOutput } from '@moelian/contracts/admin';

import type { FeedbackRow } from './feedback.repository.ts';

@Injectable()
export class FeedbackMapper {
  toAdminListOutput(rows: ReadonlyArray<FeedbackRow>, total: number): AdminFeedbackListOutput {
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
