import { describe, expect, it, vi } from 'vitest';

import type { CosBackfillClient } from '../../scripts/backfill/manga-cos.mts';
import { backfillMangaPageCounts } from '../../scripts/backfill/manga-page-count.mts';
import type { MangaPageCountTarget } from '../../scripts/backfill/manga-page-count.mts';

describe('backfill-manga-page-count', () => {
  const targets: Array<MangaPageCountTarget> = [
    {
      chapterId: 101,
      workId: 10,
      title: '第一话',
      productId: 35,
      resourceKey: 'ExtractManga/ch-101',
      currentPageCount: 0,
    },
    {
      chapterId: 102,
      workId: 10,
      title: '第二话',
      productId: 36,
      resourceKey: 'ExtractManga/ch-102',
      currentPageCount: null,
    },
    {
      chapterId: 103,
      workId: 10,
      title: '第三话',
      productId: 37,
      resourceKey: 'ExtractManga/ch-103',
      currentPageCount: 0,
    },
    {
      chapterId: 104,
      workId: 10,
      title: '第四话',
      productId: 38,
      resourceKey: 'ExtractManga/ch-104',
      currentPageCount: 0,
    },
  ];

  const cos: CosBackfillClient = {
    async listDirectoryEntries(prefix) {
      if (prefix === 'ExtractManga/ch-101') {
        return [
          { key: `${prefix}/0-0.jpg`, storageName: '0-0.jpg', size: 1000 },
          { key: `${prefix}/0-1.png`, storageName: '0-1.png', size: 1200 },
        ];
      }
      if (prefix === 'ExtractManga/ch-102') {
        return [{ key: `${prefix}/note.txt`, storageName: 'note.txt', size: 32 }];
      }
      if (prefix === 'ExtractManga/ch-103') {
        return [];
      }
      throw new Error('COS timeout');
    },
    async getObjectBytes() {
      return Buffer.alloc(0);
    },
  };

  it('按目录对象数回填页数、隔离单章错误并标记并发变更', async () => {
    const updatedCounts = new Map<number, number>();
    const report = await backfillMangaPageCounts(
      {
        cos,
        async listTargets() {
          return targets;
        },
        async updatePageCount(target, pageCount) {
          if (target.chapterId === 102) {
            return false;
          }
          updatedCounts.set(target.chapterId, pageCount);
          return true;
        },
      },
      { dryRun: false, concurrency: 2 },
    );

    expect(report.totalTargets).toBe(4);
    expect(report.updated).toBe(1);
    expect(report.skippedChanged).toBe(1);
    expect(report.skippedEmpty).toBe(1);
    expect(report.failed).toBe(1);
    expect(report.totalPagesDetected).toBe(3);
    expect(updatedCounts.get(101)).toBe(2);
    expect(report.outcomes.find((o) => o.chapterId === 102)?.nonImageFiles).toEqual(['note.txt']);
  });

  it('dry-run 模式仅统计不执行数据库更新', async () => {
    const updatePageCount = vi.fn<
      (target: MangaPageCountTarget, pageCount: number) => Promise<boolean>
    >(async () => true);
    const report = await backfillMangaPageCounts(
      {
        cos,
        async listTargets() {
          return targets.slice(0, 1);
        },
        updatePageCount,
      },
      { dryRun: true, concurrency: 1 },
    );

    expect(report.dryRunMatched).toBe(1);
    expect(report.updated).toBe(0);
    expect(report.totalPagesDetected).toBe(2);
    expect(updatePageCount).not.toHaveBeenCalled();
  });
});
