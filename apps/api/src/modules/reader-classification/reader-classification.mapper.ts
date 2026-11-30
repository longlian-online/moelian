import { Injectable } from '@nestjs/common';

import type {
  AdminWorkClassificationGenreItem,
  AdminWorkReaderClassificationSummaryOutput,
} from '@moelian/contracts/admin';
import { ENDING_TAG_NAMES, normalizeEndingTagName } from '@moelian/contracts/common';
import type { EndingTagName } from '@moelian/contracts/common';

import type { WorkClassificationSummaryRaw } from './reader-classification.repository.ts';

@Injectable()
export class ReaderClassificationMapper {
  toAdminSummaryOutput(
    raw: WorkClassificationSummaryRaw,
  ): AdminWorkReaderClassificationSummaryOutput {
    const totals = {
      all: 0,
      firstChapter: 0,
      serialLatestChapter: 0,
      completedLastChapter: 0,
    };

    for (const item of raw.sceneCounts) {
      totals.all += item.count;
      if (item.scene === 'FirstChapter') {
        totals.firstChapter += item.count;
      } else if (item.scene === 'SerialLatestChapter') {
        totals.serialLatestChapter += item.count;
      } else {
        totals.completedLastChapter += item.count;
      }
    }

    const endingCounts = new Map<EndingTagName, number>([
      ['HE', 0],
      ['BE', 0],
    ]);
    for (const row of raw.endingRows) {
      const normalized = normalizeEndingTagName(row.content);
      if (normalized) {
        endingCounts.set(normalized, (endingCounts.get(normalized) ?? 0) + row.count);
      }
    }

    const genreMap = new Map<number, AdminWorkClassificationGenreItem>();
    for (const row of raw.genreRows) {
      let entry = genreMap.get(row.tagId);
      if (!entry) {
        entry = {
          tagId: row.tagId,
          content: row.content,
          deleted: row.deleted,
          total: 0,
          firstChapter: 0,
          serialLatestChapter: 0,
          completedLastChapter: 0,
        };
        genreMap.set(row.tagId, entry);
      }
      entry.total += row.count;
      if (row.scene === 'FirstChapter') {
        entry.firstChapter += row.count;
      } else if (row.scene === 'SerialLatestChapter') {
        entry.serialLatestChapter += row.count;
      } else {
        entry.completedLastChapter += row.count;
      }
    }

    const genres = [...genreMap.values()].toSorted(
      (left, right) => right.total - left.total || left.tagId - right.tagId,
    );

    return {
      workId: raw.work.id,
      title: raw.work.title,
      serialStatus: raw.work.serial_status,
      officialTags: raw.work.officialTags,
      totals,
      endings: ENDING_TAG_NAMES.map((name) => ({
        content: name,
        count: endingCounts.get(name) ?? 0,
      })),
      genres,
    };
  }
}
