import { Injectable } from '@nestjs/common';

import type {
  AdminWorkClassificationGenreItem,
  AdminWorkReaderClassificationSummaryOutput,
} from '@moelian/contracts/admin';
import { ENDING_TAG_NAMES, normalizeEndingTagName } from '@moelian/contracts/common';
import type { EndingTagName, ReaderClassificationScene } from '@moelian/contracts/common';
import type { Prisma } from '@moelian/db';

export const WORK_CLASSIFICATION_SUMMARY_SELECT = {
  id: true,
  title: true,
  serial_status: true,
  workTags: {
    where: { tag: { deleted_at: null } },
    select: { tag: { select: { content: true } } },
  },
} satisfies Prisma.WorkSelect;

type WorkClassificationSummaryWork = Prisma.WorkGetPayload<{
  select: typeof WORK_CLASSIFICATION_SUMMARY_SELECT;
}>;

export interface GenreSummarySqlRow {
  readonly tag_id: number;
  readonly content: string;
  readonly deleted_at: Date | null;
  readonly scene: ReaderClassificationScene;
  readonly count: number;
}

export interface WorkClassificationSummaryInput {
  readonly work: WorkClassificationSummaryWork;
  readonly sceneGroups: ReadonlyArray<{
    readonly scene: ReaderClassificationScene;
    readonly _count: { readonly _all: number };
  }>;
  readonly endingTagGroups: ReadonlyArray<{
    readonly endingTagId: number;
    readonly count: number;
  }>;
  readonly genreRows: ReadonlyArray<GenreSummarySqlRow>;
}

type SceneCountKey = 'firstChapter' | 'serialLatestChapter' | 'completedLastChapter';

const SCENE_COUNT_KEY: Readonly<Record<ReaderClassificationScene, SceneCountKey>> = {
  FirstChapter: 'firstChapter',
  SerialLatestChapter: 'serialLatestChapter',
  CompletedLastChapter: 'completedLastChapter',
};

@Injectable()
export class ReaderClassificationsMapper {
  toAdminSummaryOutput(
    raw: WorkClassificationSummaryInput,
    endingTagContents: ReadonlyMap<number, string>,
  ): AdminWorkReaderClassificationSummaryOutput {
    const totals = {
      all: 0,
      firstChapter: 0,
      serialLatestChapter: 0,
      completedLastChapter: 0,
    };

    for (const item of raw.sceneGroups) {
      totals.all += item._count._all;
      totals[SCENE_COUNT_KEY[item.scene]] += item._count._all;
    }

    const endingCounts = new Map<EndingTagName, number>();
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
      let entry = genreMap.get(row.tag_id);
      if (!entry) {
        entry = {
          tagId: row.tag_id,
          content: row.content,
          deleted: row.deleted_at !== null,
          total: 0,
          firstChapter: 0,
          serialLatestChapter: 0,
          completedLastChapter: 0,
        };
        genreMap.set(row.tag_id, entry);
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
      officialTags: raw.work.workTags.map((item) => item.tag.content),
      totals,
      endings: ENDING_TAG_NAMES.map((name) => ({
        content: name,
        count: endingCounts.get(name) ?? 0,
      })),
      genres,
    };
  }
}
