import { Injectable } from '@nestjs/common';

import type {
  AdminWorkClassificationGenreItem,
  AdminWorkReaderClassificationSummaryOutput,
} from '@moelian/contracts/admin';
import { ENDING_TAG_NAMES, normalizeEndingTagName } from '@moelian/contracts/common';
import type { EndingTagName, ReaderClassificationScene } from '@moelian/contracts/common';

import type { WorkClassificationSummaryRaw } from './reader-classification.repository.ts';

type SceneCountKey = 'firstChapter' | 'serialLatestChapter' | 'completedLastChapter';

const SCENE_COUNT_KEY: Readonly<Record<ReaderClassificationScene, SceneCountKey>> = {
  FirstChapter: 'firstChapter',
  SerialLatestChapter: 'serialLatestChapter',
  CompletedLastChapter: 'completedLastChapter',
};

@Injectable()
export class ReaderClassificationMapper {
  toAdminSummaryOutput(
    raw: WorkClassificationSummaryRaw,
    endingTagContents: ReadonlyMap<number, string>,
  ): AdminWorkReaderClassificationSummaryOutput {
    const totals = {
      all: 0,
      firstChapter: 0,
      serialLatestChapter: 0,
      completedLastChapter: 0,
    };

    for (const item of raw.sceneCounts) {
      totals.all += item.count;
      totals[SCENE_COUNT_KEY[item.scene]] += item.count;
    }

    const endingCounts = new Map<EndingTagName, number>([
      ['HE', 0],
      ['BE', 0],
    ]);
    for (const group of raw.endingTagGroups) {
      const content = endingTagContents.get(group.endingTagId);
      if (!content) continue;
      const normalized = normalizeEndingTagName(content);
      if (normalized) {
        endingCounts.set(normalized, (endingCounts.get(normalized) ?? 0) + group.count);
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
      entry[SCENE_COUNT_KEY[row.scene]] += row.count;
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
