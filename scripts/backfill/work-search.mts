import { resolve } from 'node:path';

import type { WorkSearchCompactFields } from '@moelian/contracts/common';
import { buildWorkSearchCompactFields } from '@moelian/contracts/common';
import type { DbClient } from '@moelian/db';
import { pgIntArrayParam, pgTextArrayParam, staticDb } from '@moelian/db';

import { loadEnvFileIfExists, nonEmptyEnv } from '../local-env.mts';

export const DEFAULT_WORK_SEARCH_BACKFILL_BATCH_SIZE = 100;

const POSITIVE_INT_PATTERN = /^[1-9]\d*$/;

export interface WorkSearchBackfillItem extends WorkSearchCompactFields {
  id: number;
  title: string;
  author: string;
  group: string | null;
}

interface WorkSearchBackfillProgress {
  batchIndex: number;
  lastId: number;
  scannedInBatch: number;
  mismatchedInBatch: number;
  updatedInBatch: number;
}

export interface WorkSearchBackfillOptions {
  dryRun?: boolean;
  batchSize?: number;
  onBatch?: (progress: WorkSearchBackfillProgress) => void;
}

export interface WorkSearchBackfillReport {
  dryRun: boolean;
  scanned: number;
  mismatched: number;
  updated: number;
  skippedChanged: number;
  batches: number;
  elapsedMs: number;
}

export const parsePositiveIntOption = (raw: string | undefined, flagName: string): number => {
  if (raw === undefined || !POSITIVE_INT_PATTERN.test(raw.trim())) {
    throw new Error(`参数 ${flagName} 必须为正整数（收到：${raw ?? '空'}）`);
  }
  const value = Number(raw.trim());
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`参数 ${flagName} 超出安全整数范围：${raw}`);
  }
  return value;
};

export const resolveWorkSearchBackfillEnv = (
  repoRoot: string,
  envFilePath?: string,
  rawEnv: NodeJS.ProcessEnv = process.env,
): { databaseUrl: string } => {
  const skipDotEnv = nonEmptyEnv(rawEnv.MOELIAN_SKIP_DOTENV)?.toLowerCase() === 'true';
  const fileVars =
    envFilePath !== undefined
      ? loadEnvFileIfExists(resolve(envFilePath))
      : skipDotEnv
        ? null
        : loadEnvFileIfExists(resolve(repoRoot, '.env'));

  if (envFilePath !== undefined && fileVars === null) {
    throw new Error(`指定的环境变量文件不存在：${resolve(envFilePath)}`);
  }

  const merged: Record<string, string | undefined> = {
    ...fileVars,
    ...rawEnv,
  };
  const databaseUrl = nonEmptyEnv(merged.DATABASE_URL);
  if (databaseUrl === undefined) {
    throw new Error('缺少必填环境变量：DATABASE_URL');
  }
  return { databaseUrl };
};

/** 单批乐观条件回填检索派生列 SQL：单次往返且不触发 updated_at 变更，保真原 updated_at。 */
export const buildBackfillWorkSearchBatchPlan = (items: Array<WorkSearchBackfillItem>) => {
  const ids = items.map((item) => item.id);
  const titles = items.map((item) => item.title);
  const authors = items.map((item) => item.author);
  const groups = items.map((item) => item.group);
  const searchTitles = items.map((item) => item.search_title_compact);
  const searchAuthors = items.map((item) => item.search_author_compact);
  const searchGroups = items.map((item) => item.search_group_compact);

  return staticDb.raw.sql`
    UPDATE "Work" AS w
    SET
      "search_title_compact" = v.search_title_compact,
      "search_author_compact" = v.search_author_compact,
      "search_group_compact" = v.search_group_compact
    FROM unnest(
      ${pgIntArrayParam(ids)},
      ${pgTextArrayParam(titles)},
      ${pgTextArrayParam(authors)},
      ${pgTextArrayParam(groups)},
      ${pgTextArrayParam(searchTitles)},
      ${pgTextArrayParam(searchAuthors)},
      ${pgTextArrayParam(searchGroups)}
    ) AS v(
      id,
      title,
      author,
      group_text,
      search_title_compact,
      search_author_compact,
      search_group_compact
    )
    WHERE w."id" = v.id
      AND w."title" = v.title
      AND w."author" = v.author
      AND w."group" IS NOT DISTINCT FROM v.group_text
      AND (
        w."search_title_compact" IS DISTINCT FROM v.search_title_compact
        OR w."search_author_compact" IS DISTINCT FROM v.search_author_compact
        OR w."search_group_compact" IS DISTINCT FROM v.search_group_compact
      )
  `
    .affectedCount()
    .build();
};

/** 幂等分批回填全量作品检索派生列，适用于上线前存量灌值与旧副本下线后的最终校对。 */
export const backfillWorkSearchFields = async (
  db: DbClient,
  options: WorkSearchBackfillOptions = {},
): Promise<WorkSearchBackfillReport> => {
  const startedAt = performance.now();
  const dryRun = options.dryRun ?? false;
  const batchSize = options.batchSize ?? DEFAULT_WORK_SEARCH_BACKFILL_BATCH_SIZE;

  let cursor = 0;
  let scanned = 0;
  let mismatched = 0;
  let updated = 0;
  let skippedChanged = 0;
  let batches = 0;

  for (;;) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- 按主键游标顺序分批扫描作品表
    const rows = await db.orm.public.Work.where((w) => w.id.gt(cursor))
      .select(
        'id',
        'title',
        'author',
        'group',
        'search_title_compact',
        'search_author_compact',
        'search_group_compact',
      )
      .orderBy((w) => w.id.asc())
      .limit(batchSize)
      .all();
    if (rows.length === 0) break;

    batches += 1;
    scanned += rows.length;

    const batch: Array<WorkSearchBackfillItem> = [];
    for (const row of rows) {
      const next = buildWorkSearchCompactFields(row);
      if (
        next.search_title_compact === row.search_title_compact &&
        next.search_author_compact === row.search_author_compact &&
        next.search_group_compact === row.search_group_compact
      ) {
        continue;
      }
      batch.push({
        id: row.id,
        title: row.title,
        author: row.author,
        group: row.group,
        ...next,
      });
    }

    mismatched += batch.length;
    let updatedInBatch = 0;
    if (!dryRun && batch.length > 0) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- 单批乐观更新完成后再推进下一游标
      updatedInBatch = (await db.execute(buildBackfillWorkSearchBatchPlan(batch))).affectedRows;
      updated += updatedInBatch;
      skippedChanged += batch.length - updatedInBatch;
    }

    const lastRow = rows.at(-1);
    if (!lastRow) break;
    cursor = lastRow.id;

    options.onBatch?.({
      batchIndex: batches,
      lastId: cursor,
      scannedInBatch: rows.length,
      mismatchedInBatch: batch.length,
      updatedInBatch,
    });

    if (rows.length < batchSize) break;
  }

  return {
    dryRun,
    scanned,
    mismatched,
    updated,
    skippedChanged,
    batches,
    elapsedMs: Math.max(0, Math.round(performance.now() - startedAt)),
  };
};
