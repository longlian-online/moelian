import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { createPrismaClient } from '@moelian/db';

import {
  backfillWorkSearchFields,
  DEFAULT_WORK_SEARCH_BACKFILL_BATCH_SIZE,
  parsePositiveIntOption,
  resolveWorkSearchBackfillEnv,
} from './backfill/work-search.mts';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const USAGE = `用法：node scripts/backfill-work-search.mts [选项]

按 @moelian/contracts 单一真源幂等分批回填 Work.search_{title,author,group}_compact（保真 updated_at）。

选项：
  --dry-run             仅扫描统计待回填条数，不写库
  --batch-size <N>      单批处理作品数（默认 ${DEFAULT_WORK_SEARCH_BACKFILL_BATCH_SIZE}）
  --env-file <path>     显式指定 .env 文件路径
  -h, --help            显示帮助
`;

const run = async (): Promise<void> => {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      'dry-run': { type: 'boolean', default: false },
      'batch-size': { type: 'string' },
      'env-file': { type: 'string' },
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
  const batchSize =
    values['batch-size'] !== undefined
      ? parsePositiveIntOption(values['batch-size'], '--batch-size')
      : DEFAULT_WORK_SEARCH_BACKFILL_BATCH_SIZE;
  const { databaseUrl } = resolveWorkSearchBackfillEnv(REPO_ROOT, values['env-file']);
  const db = createPrismaClient({ connectionString: databaseUrl });

  try {
    const report = await backfillWorkSearchFields(db, {
      dryRun,
      batchSize,
      onBatch({ batchIndex, lastId, scannedInBatch, mismatchedInBatch, updatedInBatch }) {
        if (mismatchedInBatch === 0) return;
        process.stdout.write(
          `[batch ${batchIndex}] lastId=${lastId} scanned=${scannedInBatch} mismatched=${mismatchedInBatch} updated=${updatedInBatch}\n`,
        );
      },
    });

    process.stdout.write(
      `汇总 (dryRun=${report.dryRun}, elapsed=${(report.elapsedMs / 1000).toFixed(2)}s): ` +
        `batches=${report.batches} scanned=${report.scanned} mismatched=${report.mismatched} ` +
        `updated=${report.updated} skippedChanged=${report.skippedChanged}\n`,
    );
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
