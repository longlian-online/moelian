import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { ResourceStatus, ResourceType } from '@moelian/contracts/common';
import { and, createPrismaClient } from '@moelian/db';

import {
  createCosBackfillClient,
  parsePositiveIntOption,
  resolveBackfillEnv,
  writeJsonReport,
} from './backfill/manga-cos.mts';
import { backfillMangaResourceMeta } from './backfill/manga-meta.mts';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_CONCURRENCY = 5;
const DEFAULT_PAGE_CONCURRENCY = 6;

const USAGE = `用法：node scripts/backfill-manga-meta.mts [选项]

为所有缺失 MangaResourceMeta 的 Active ExtractManga 资源从 COS 回填画页宽高（逐章幂等落盘）。

选项：
  --dry-run                  仅拉取校验不写库
  --limit <N>                最多处理 N 条待回填资源
  --resource-id <id>         仅处理指定 resource_id
  --concurrency <N>          章节并发数（默认 ${DEFAULT_CONCURRENCY}）
  --page-concurrency <N>     单章内画页并发数（默认 ${DEFAULT_PAGE_CONCURRENCY}）
  --env-file <path>          显式指定 .env 文件路径
  --report <path>            输出完整统计与异常明细 JSON 报告
  -h, --help                 显示帮助
`;

const run = async (): Promise<void> => {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      'dry-run': { type: 'boolean', default: false },
      limit: { type: 'string' },
      'resource-id': { type: 'string' },
      concurrency: { type: 'string' },
      'page-concurrency': { type: 'string' },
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
  const resourceId =
    values['resource-id'] !== undefined
      ? parsePositiveIntOption(values['resource-id'], '--resource-id')
      : undefined;
  const concurrency =
    values.concurrency !== undefined
      ? parsePositiveIntOption(values.concurrency, '--concurrency')
      : DEFAULT_CONCURRENCY;
  const pageConcurrency =
    values['page-concurrency'] !== undefined
      ? parsePositiveIntOption(values['page-concurrency'], '--page-concurrency')
      : DEFAULT_PAGE_CONCURRENCY;

  const env = resolveBackfillEnv(REPO_ROOT, values['env-file']);
  const cos = createCosBackfillClient(env.cos);
  const db = createPrismaClient({ connectionString: env.databaseUrl });

  try {
    const report = await backfillMangaResourceMeta(
      {
        cos,
        async listTargets(filter) {
          const rows = await db.orm.public.Resource.where((r) =>
            and(
              r.type.eq(ResourceType.ExtractManga),
              r.status.eq(ResourceStatus.Active),
              r.mangaMeta.none(),
            ),
          )
            .with((q) =>
              filter.resourceId !== undefined ? q.where({ id: filter.resourceId }) : undefined,
            )
            .select('id', 'key')
            .orderBy((r) => r.id.asc())
            .with((q) => (filter.limit !== undefined ? q.limit(filter.limit) : undefined))
            .all();
          return rows.map((row) => ({ resourceId: row.id, key: row.key }));
        },
        async saveMeta(targetResourceId, pagesMeta) {
          const inserted = await db.orm.public.MangaResourceMeta.createAndCount(
            [{ resource_id: targetResourceId, pages_meta: pagesMeta }],
            { onConflict: 'skip' },
          );
          return inserted > 0;
        },
        onProgress({ completed, total, outcome }) {
          const skipSuffix = outcome.skippedPages > 0 ? ` skipped=${outcome.skippedPages}` : '';
          const errSuffix = outcome.error !== undefined ? ` error=${outcome.error}` : '';
          process.stdout.write(
            `[${completed}/${total}] resource=${outcome.resourceId} status=${outcome.status} pages=${outcome.validPages}/${outcome.totalEntries}${skipSuffix}${errSuffix}\n`,
          );
        },
      },
      {
        dryRun,
        limit,
        resourceId,
        concurrency,
        pageConcurrency,
      },
    );

    if (values.report !== undefined) {
      const savedPath = writeJsonReport(values.report, report);
      process.stdout.write(`报告已写入：${savedPath}\n`);
    }

    process.stdout.write(
      `\n汇总 (dryRun=${report.dryRun}, elapsed=${(report.elapsedMs / 1000).toFixed(1)}s): ` +
        `targets=${report.totalTargets} inserted=${report.inserted} alreadyExists=${report.alreadyExists} ` +
        `dryRunMatched=${report.dryRunMatched} skippedEmpty=${report.skippedEmpty} failed=${report.failed} ` +
        `pagesValid=${report.validPages}/${report.totalEntries} skippedPages=${report.skippedPages} ` +
        `modes(64k=${report.probeModes.range_64k},256k=${report.probeModes.range_256k},full=${report.probeModes.full})\n`,
    );

    if (report.failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    await db.close();
  }
};

try {
  await run();
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}
