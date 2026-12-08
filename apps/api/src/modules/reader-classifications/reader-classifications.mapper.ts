import { Injectable } from '@nestjs/common';

import type {
  AdminWorkClassificationGenreItem,
  AdminWorkReaderClassificationSummaryOutput,
} from '@moelian/contracts/admin';
import type { ReaderClassificationScene } from '@moelian/contracts/common';
import type { Prisma, Tag } from '@moelian/db';

export const WORK_CLASSIFICATION_SUMMARY_SELECT = {
  id: true,
  title: true,
  serial_status: true,
  workTags: {
    where: { tag: { deleted_at: null } },
    select: { tag: { select: { id: true, name: true, kind: true } } },
    orderBy: { tag_id: 'asc' },
  },
} satisfies Prisma.WorkSelect;

type WorkClassificationSummaryWork = Prisma.WorkGetPayload<{
  select: typeof WORK_CLASSIFICATION_SUMMARY_SELECT;
}>;

export interface GenreSummarySqlRow {
  readonly tag_id: number;
  readonly name: string;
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
    endingTags: ReadonlyArray<Pick<Tag, 'id' | 'name' | 'deleted_at'>>,
  ): AdminWorkReaderClassificationSummaryOutput {
    const officialTags = raw.work.workTags.map((item) => item.tag);
    const officialTagIds = new Set(officialTags.map((tag) => tag.id));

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

    const endingCounts = new Map<number, number>();
    for (const group of raw.endingTagGroups) {
      endingCounts.set(group.endingTagId, (endingCounts.get(group.endingTagId) ?? 0) + group.count);
    }

    const genreMap = new Map<number, AdminWorkClassificationGenreItem>();
    for (const row of raw.genreRows) {
      let entry = genreMap.get(row.tag_id);
      if (!entry) {
        entry = {
          tagId: row.tag_id,
          name: row.name,
          deleted: row.deleted_at !== null,
          total: 0,
          firstChapter: 0,
          serialLatestChapter: 0,
          completedLastChapter: 0,
          adopted: officialTagIds.has(row.tag_id),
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
      officialTags,
      totals,
      endings: endingTags.map((tag) => ({
        tagId: tag.id,
        name: tag.name,
        deleted: tag.deleted_at !== null,
        count: endingCounts.get(tag.id) ?? 0,
        adopted: officialTagIds.has(tag.id),
      })),
      genres,
    };
  }
}
