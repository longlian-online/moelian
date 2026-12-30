import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { ContentType, createPrismaClient, Prisma, ResourceStatus, ResourceType } from '@moelian/db';

import {
  createCosBackfillClient,
  parsePositiveIntOption,
  resolveBackfillEnv,
  writeJsonReport,
} from './backfill/manga-cos.mts';
import { backfillMangaPageCounts } from './backfill/manga-page-count.mts';
import type { MangaPageCountTarget } from './backfill/manga-page-count.mts';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_CONCURRENCY = 8;

const USAGE = `用法：node scripts/backfill-manga-page-count.mts [选项]

为 page_count 为空或 0 的有效漫画章节从 COS 列举实际页数并回填 Chapter.page_count。

选项：
  --dry-run             仅统计不写库
  --limit <N>           最多处理 N 个章节
  --chapter-id <id>     仅处理指定 chapter_id
  --concurrency <N>     章节并发数（默认 ${DEFAULT_CONCURRENCY}）
  --env-file <path>     显式指定 .env 文件路径
  --report <path>       输出完整明细 JSON 报告
  -h, --help            显示帮助
`;

const run = async (): Promise<void> => {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      'dry-run': { type: 'boolean', default: false },
      limit: { type: 'string' },
      'chapter-id': { type: 'string' },
      concurrency: { type: 'string' },
      'env-file': { type: 'string' },
      report: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
    allowPositionals: false,
  });

  if (values.help) {
    process.stdout.write(USAGE);
    return;
  }

  const dryRun = values['dry-run'];
  const limit =
    values.limit !== undefined ? parsePositiveIntOption(values.limit, '--limit') : undefined;
  const chapterId =
    values['chapter-id'] !== undefined
      ? parsePositiveIntOption(values['chapter-id'], '--chapter-id')
      : undefined;
  const concurrency =
    values.concurrency !== undefined
      ? parsePositiveIntOption(values.concurrency, '--concurrency')
      : DEFAULT_CONCURRENCY;

  const env = resolveBackfillEnv(REPO_ROOT, values['env-file']);
  const cos = createCosBackfillClient(env.cos);
  const db = createPrismaClient({ connectionString: env.databaseUrl });

  try {
    const report = await backfillMangaPageCounts(
      {
        cos,
        async listTargets(filter) {
          const rows = await db.chapter.findMany({
            where: {
              id: filter.chapterId,
              deleted_at: null,
              product_id: { not: null },
              work: { deleted_at: null, content_type: ContentType.Manga },
              OR: [{ page_count: null }, { page_count: 0 }],
              product: {
                is: {
                  type: ResourceType.ExtractManga,
                  status: ResourceStatus.Active,
                },
              },
            },
            select: {
              id: true,
              work_id: true,
              title: true,
              product_id: true,
              page_count: true,
              product: { select: { key: true } },
            },
            orderBy: { id: 'asc' },
            take: filter.limit,
          });
          const result: Array<MangaPageCountTarget> = [];
          for (const row of rows) {
            if (row.product_id === null || row.product === null) continue;
            result.push({
              chapterId: row.id,
              workId: row.work_id,
              title: row.title,
              productId: row.product_id,
              resourceKey: row.product.key,
              currentPageCount: row.page_count,
            });
          }
          return result;
        },
        async updatePageCount(target, pageCount) {
          // 绑定 product_id 与 page_count 初始态，避免覆盖并发替换/理图后的最新页数。
          const result = await db.chapter.updateMany({
            where: {
              id: target.chapterId,
              product_id: target.productId,
              deleted_at: null,
              OR: [{ page_count: null }, { page_count: 0 }],
            },
            data: { page_count: pageCount },
          });
          return result.count > 0;
        },
        onProgress({ completed, total, outcome }) {
          const nonImgSuffix =
            outcome.nonImageFiles.length > 0
              ? ` nonImageFiles=${outcome.nonImageFiles.join(',')}`
              : '';
          const errSuffix = outcome.error !== undefined ? ` error=${outcome.error}` : '';
          process.stdout.write(
            `[${completed}/${total}] chapter=${outcome.chapterId} resource=${outcome.productId} status=${outcome.status} pages=${outcome.detectedPageCount}${nonImgSuffix}${errSuffix}\n`,
          );
        },
      },
      {
        dryRun,
        limit,
        chapterId,
        concurrency,
      },
    );

    let syncedLengthWorks = 0;
    if (!dryRun) {
      const affectedWorkIds = [
        ...new Set(
          report.outcomes
            .filter((outcome) => outcome.status === 'updated')
            .map((outcome) => outcome.workId),
        ),
      ];
      if (affectedWorkIds.length > 0) {
        // 同步重算受影响漫画作品的自动篇幅（仅统计已发布未删除章节累计页数）
        syncedLengthWorks = await db.$executeRaw(Prisma.sql`
          WITH volume_stats AS (
            SELECT
              "work_id",
              COALESCE(SUM("page_count"), 0)::bigint AS total_pages
            FROM "Chapter"
            WHERE "work_id" = ANY(${affectedWorkIds}::integer[])
              AND "status" = 'Published'
              AND "deleted_at" IS NULL
            GROUP BY "work_id"
          ),
          computed AS (
            SELECT
              w."id",
              CASE
                WHEN COALESCE(s.total_pages, 0) >= 500 THEN 'Long'::"LengthType"
                WHEN COALESCE(s.total_pages, 0) >= 100 THEN 'Medium'::"LengthType"
                ELSE 'Short'::"LengthType"
              END AS next_length_type
            FROM "Work" w
            LEFT JOIN volume_stats s ON s."work_id" = w."id"
            WHERE w."id" = ANY(${affectedWorkIds}::integer[])
              AND w."content_type" = 'Manga'
              AND w."deleted_at" IS NULL
          )
          UPDATE "Work" w
          SET "length_type" = c.next_length_type
          FROM computed c
          WHERE w."id" = c."id"
            AND w."length_type" IS DISTINCT FROM c.next_length_type
        `);
      }
    }

    if (values.report !== undefined) {
      const savedPath = writeJsonReport(values.report, report);
      process.stdout.write(`报告已写入：${savedPath}\n`);
    }

    process.stdout.write(
      `\n汇总 (dryRun=${report.dryRun}, elapsed=${(report.elapsedMs / 1000).toFixed(1)}s): ` +
        `targets=${report.totalTargets} updated=${report.updated} dryRunMatched=${report.dryRunMatched} ` +
        `skippedEmpty=${report.skippedEmpty} skippedChanged=${report.skippedChanged} ` +
        `failed=${report.failed} totalPagesDetected=${report.totalPagesDetected} ` +
        `syncedLengthWorks=${syncedLengthWorks}\n`,
    );

    if (report.failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    await db.$disconnect();
  }
};

try {
  await run();
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}
