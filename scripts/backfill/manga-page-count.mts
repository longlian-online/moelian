import {
  extractFileExtension,
  isAllowedMangaExt,
  WORK_LENGTH_THRESHOLDS,
} from '@moelian/contracts/common';
import type { DbClient } from '@moelian/db';
import { pgIntArrayParam } from '@moelian/db';

import type { CosBackfillClient } from './manga-cos.mts';
import { runWithConcurrency } from './manga-cos.mts';

export interface MangaPageCountTarget {
  chapterId: number;
  workId: number;
  title: string;
  productId: number;
  resourceKey: string;
  currentPageCount: number | null;
}

interface ChapterPageCountOutcome {
  chapterId: number;
  workId: number;
  productId: number;
  resourceKey: string;
  status: 'updated' | 'skipped_changed' | 'dry_run' | 'skipped_empty' | 'failed';
  previousPageCount: number | null;
  detectedPageCount: number;
  nonImageFiles: Array<string>;
  error?: string;
}

interface MangaPageCountBackfillReport {
  dryRun: boolean;
  totalTargets: number;
  updated: number;
  dryRunMatched: number;
  skippedEmpty: number;
  skippedChanged: number;
  failed: number;
  totalPagesDetected: number;
  elapsedMs: number;
  outcomes: Array<ChapterPageCountOutcome>;
}

interface MangaPageCountBackfillDeps {
  listTargets(filter: { limit?: number; chapterId?: number }): Promise<Array<MangaPageCountTarget>>;
  updatePageCount(target: MangaPageCountTarget, pageCount: number): Promise<boolean>;
  cos: CosBackfillClient;
  onProgress?: (progress: {
    completed: number;
    total: number;
    outcome: ChapterPageCountOutcome;
  }) => void;
}

interface MangaPageCountBackfillOptions {
  dryRun: boolean;
  limit?: number;
  chapterId?: number;
  concurrency: number;
}

export const backfillMangaPageCounts = async (
  deps: MangaPageCountBackfillDeps,
  options: MangaPageCountBackfillOptions,
): Promise<MangaPageCountBackfillReport> => {
  const startedAt = performance.now();
  const targets = await deps.listTargets({
    limit: options.limit,
    chapterId: options.chapterId,
  });

  const outcomes: Array<ChapterPageCountOutcome> = [];
  let completed = 0;
  let updated = 0;
  let dryRunMatched = 0;
  let skippedEmpty = 0;
  let skippedChanged = 0;
  let failed = 0;
  let totalPagesDetected = 0;

  await runWithConcurrency(targets, options.concurrency, async (target) => {
    let outcome: ChapterPageCountOutcome;
    try {
      const entries = await deps.cos.listDirectoryEntries(target.resourceKey);
      const detectedPageCount = entries.length;
      const nonImageFiles = entries
        .filter((entry) => !isAllowedMangaExt(extractFileExtension(entry.storageName)))
        .map((entry) => entry.storageName);

      totalPagesDetected += detectedPageCount;

      if (detectedPageCount === 0) {
        skippedEmpty += 1;
        outcome = {
          chapterId: target.chapterId,
          workId: target.workId,
          productId: target.productId,
          resourceKey: target.resourceKey,
          status: 'skipped_empty',
          previousPageCount: target.currentPageCount,
          detectedPageCount: 0,
          nonImageFiles,
        };
      } else if (options.dryRun) {
        dryRunMatched += 1;
        outcome = {
          chapterId: target.chapterId,
          workId: target.workId,
          productId: target.productId,
          resourceKey: target.resourceKey,
          status: 'dry_run',
          previousPageCount: target.currentPageCount,
          detectedPageCount,
          nonImageFiles,
        };
      } else {
        const didUpdate = await deps.updatePageCount(target, detectedPageCount);
        if (didUpdate) {
          updated += 1;
        } else {
          skippedChanged += 1;
        }
        outcome = {
          chapterId: target.chapterId,
          workId: target.workId,
          productId: target.productId,
          resourceKey: target.resourceKey,
          status: didUpdate ? 'updated' : 'skipped_changed',
          previousPageCount: target.currentPageCount,
          detectedPageCount,
          nonImageFiles,
        };
      }
    } catch (error: unknown) {
      failed += 1;
      outcome = {
        chapterId: target.chapterId,
        workId: target.workId,
        productId: target.productId,
        resourceKey: target.resourceKey,
        status: 'failed',
        previousPageCount: target.currentPageCount,
        detectedPageCount: 0,
        nonImageFiles: [],
        error: error instanceof Error ? error.message : String(error),
      };
    }

    outcomes.push(outcome);
    completed += 1;
    deps.onProgress?.({ completed, total: targets.length, outcome });
  });

  outcomes.sort((left, right) => left.chapterId - right.chapterId);

  return {
    dryRun: options.dryRun,
    totalTargets: targets.length,
    updated,
    dryRunMatched,
    skippedEmpty,
    skippedChanged,
    failed,
    totalPagesDetected,
    elapsedMs: Math.max(0, Math.round(performance.now() - startedAt)),
    outcomes,
  };
};

/** 重算回填涉及的漫画作品自动篇幅；若作品仍有已发布章缺失有效页数则保留原篇幅防误降档。 */
export const syncBackfilledMangaWorkLengths = async (
  db: Pick<DbClient, 'execute' | 'raw'>,
  workIds: ReadonlyArray<number>,
): Promise<number> => {
  const uniqueWorkIds = [...new Set(workIds)];
  if (uniqueWorkIds.length === 0) {
    return 0;
  }

  const idsParam = pgIntArrayParam(uniqueWorkIds);
  const plan = db.raw.sql`
    WITH volume_stats AS (
      SELECT
        "work_id",
        COUNT(*) FILTER (WHERE "page_count" IS NULL OR "page_count" <= 0)::integer AS missing_page_chapter_count,
        COALESCE(SUM("page_count"), 0)::bigint AS total_pages
      FROM "Chapter"
      WHERE "work_id" = ANY(${idsParam})
        AND "status" = 'Published'
        AND "deleted_at" IS NULL
      GROUP BY "work_id"
    ),
    computed AS (
      SELECT
        w."id",
        CASE
          WHEN COALESCE(s.missing_page_chapter_count, 0) > 0 THEN w."length_type"
          WHEN COALESCE(s.total_pages, 0) >= ${WORK_LENGTH_THRESHOLDS.manga.longMinPages} THEN 'Long'::"LengthType"
          WHEN COALESCE(s.total_pages, 0) >= ${WORK_LENGTH_THRESHOLDS.manga.mediumMinPages} THEN 'Medium'::"LengthType"
          ELSE 'Short'::"LengthType"
        END AS next_length_type
      FROM "Work" w
      LEFT JOIN volume_stats s ON s."work_id" = w."id"
      WHERE w."id" = ANY(${idsParam})
        AND w."content_type" = 'Manga'
        AND w."deleted_at" IS NULL
    )
    UPDATE "Work" w
    SET "length_type" = c.next_length_type
    FROM computed c
    WHERE w."id" = c."id"
      AND w."length_type" IS DISTINCT FROM c.next_length_type
  `
    .affectedCount()
    .build();

  const result = await db.execute(plan);
  return result.affectedRows;
};
