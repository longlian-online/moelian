import { extractFileExtension, isAllowedMangaExt } from '@moelian/contracts/common';

import { runWithConcurrency } from './manga-cos.mts';
import type { CosBackfillClient } from './manga-cos.mts';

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
