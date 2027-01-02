import { Injectable } from '@nestjs/common';

import type {
  AdminWorkClassificationGenreItem,
  AdminWorkReaderClassificationSummaryOutput,
} from '@moelian/contracts/admin';
import type { ReaderClassificationScene } from '@moelian/contracts/common';
import type { Models, Shape } from '@moelian/db';

type WorkClassificationSummaryWork = Shape<
  Models.public_Work,
  { '+': 'id' | 'title' | 'serial_status' }
> & {
  workTags: Array<{
    tag_id: number;
    tag: Shape<Models.public_Tag, { '+': 'id' | 'name' | 'kind' }> | null;
  }>;
};

interface GenreSummarySqlRow {
  tag_id: number;
  name: string;
  deleted_at: Date | null;
  scene: ReaderClassificationScene;
  count: number;
}

export interface WorkClassificationSummaryInput {
  work: WorkClassificationSummaryWork;
  sceneGroups: Array<{
    scene: ReaderClassificationScene;
    count: number;
  }>;
  endingTagGroups: Array<{
    endingTagId: number;
    count: number;
  }>;
  genreRows: Array<GenreSummarySqlRow>;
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
    endingTags: Array<Shape<Models.public_Tag, { '+': 'id' | 'name' | 'deleted_at' }>>,
  ): AdminWorkReaderClassificationSummaryOutput {
    const officialTags = raw.work.workTags.flatMap((item) => (item.tag ? [item.tag] : []));
    const officialTagIds = new Set(officialTags.map((tag) => tag.id));

    const totals = {
      all: 0,
      firstChapter: 0,
      serialLatestChapter: 0,
      completedLastChapter: 0,
    };

    for (const item of raw.sceneGroups) {
      totals.all += item.count;
      totals[SCENE_COUNT_KEY[item.scene]] += item.count;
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
