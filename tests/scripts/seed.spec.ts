import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PGlite } from '@electric-sql/pglite';
import { createPgConfig } from '@electric-sql/pglite/node-postgres';
import bcrypt from 'bcrypt';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  formatSiteDate,
  NovelIndexSchema,
  PasswordSchema,
  UsernameSchema,
} from '@moelian/contracts/common';
import type { DbClient } from '@moelian/db';
import { AccountStatus, and, countRows, createPrismaClient, PublishStatus } from '@moelian/db';
import { listMigrationNames, readMigrationSql } from '@moelian/db/migrations';

import { DEV_SEED_ACCOUNTS } from '../../scripts/seed/accounts.mts';
import { seedDevDatabase, TRUNCATE_TABLES } from '../../scripts/seed/database.mts';

const REPO_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const MODEL_NAME_PATTERN = /^model\s+(\w+)\s*\{/gm;

const patchPgliteParseForPrisma = (pgConfig: ReturnType<typeof createPgConfig>): void => {
  const originalParse = pgConfig.connection.parse.bind(pgConfig.connection);
  pgConfig.connection.parse = (query: unknown) => {
    if (query && typeof query === 'object') {
      const types: unknown = Reflect.get(query, 'types');
      if (types !== undefined && !Array.isArray(types)) {
        return originalParse({ ...query, types: undefined });
      }
    }
    return originalParse(query);
  };
};

describe('seedDevDatabase（真实 PGlite 全量迁移库）', () => {
  let pg: PGlite;
  let db: DbClient;
  let storageDir: string;

  beforeAll(async () => {
    pg = new PGlite();
    const migrations = await listMigrationNames();
    for (const name of migrations) {
      await pg.exec(await readMigrationSql(name));
    }

    const pgConfig = createPgConfig(pg);
    patchPgliteParseForPrisma(pgConfig);
    db = createPrismaClient({
      host: pgConfig.host,
      port: pgConfig.port,
      user: pgConfig.user,
      password: pgConfig.password,
      database: pgConfig.database,
      max: 1,
      // @ts-expect-error -- PGlite createPgConfig 注入的虚拟连接构造器不在 @types/pg 公开类型内
      connection: pgConfig.connection,
    });
    storageDir = await mkdtemp(join(tmpdir(), 'moelian-seed-assets-'));
  }, 30_000);

  afterAll(async () => {
    await db.close();
    await pg.close();
    await rm(storageDir, { recursive: true, force: true });
  });

  it('TRUNCATE_TABLES 覆盖 schema.prisma 中全部业务模型表', async () => {
    const schemaSource = await readFile(
      resolve(REPO_ROOT, 'packages/db/prisma/schema.prisma'),
      'utf8',
    );
    const schemaModels = Array.from(schemaSource.matchAll(MODEL_NAME_PATTERN), (m) => m[1]).filter(
      (name): name is string => name !== undefined,
    );
    expect(schemaModels.length).toBeGreaterThan(0);
    expect(new Set(TRUNCATE_TABLES)).toEqual(new Set(schemaModels));
  });

  it('黄金分页规模灌数满足全部约束并覆盖多页/边界态，二次 if-empty 幂等跳过，reset 干净重建', async () => {
    const fixedNow = new Date('2026-12-06T06:00:00.000Z');
    const first = await seedDevDatabase(db, {
      mode: 'if-empty',
      storageDir,
      bcryptRounds: 4,
      now: fixedNow,
    });
    expect(first.status).toBe('seeded');
    expect(first.counts).toMatchObject({
      admins: 6,
      tags: 26,
      works: 32,
      feedbacks: 30,
      classifications: 14,
    });
    expect((first.counts?.chapters ?? 0) >= 80).toBe(true);
    expect((first.counts?.analyticsEvents ?? 0) >= 600).toBe(true);

    // 验证主力作品章节数跨过 20/页分页阈值，且覆盖 0 话草稿、无封面与停用成员等边界态
    const flagshipManga = await db.orm.public.Work.where({ title: '晴空下的图书馆' })
      .include('chapters', (chapters) => chapters.count())
      .firstOrThrow();
    expect(flagshipManga.chapters).toBe(24);
    expect(await countRows(db.orm.public.Admin.where({ status: AccountStatus.Disabled }))).toBe(1);
    expect(await countRows(db.orm.public.Work.where({ cover_id: null }))).toBeGreaterThanOrEqual(2);
    expect(
      await countRows(
        db.orm.public.Work.where((w) => and(w.status.eq(PublishStatus.Draft), w.chapters.none())),
      ),
    ).toBeGreaterThanOrEqual(2);

    const adminRow = await db.orm.public.Admin.where({
      username: DEV_SEED_ACCOUNTS.admin.username,
      deleted_at: null,
    }).firstOrThrow();
    expect(() => UsernameSchema.parse(DEV_SEED_ACCOUNTS.admin.username)).not.toThrow();
    expect(() => PasswordSchema.parse(DEV_SEED_ACCOUNTS.admin.password)).not.toThrow();
    expect(() => UsernameSchema.parse(DEV_SEED_ACCOUNTS.editor.username)).not.toThrow();
    expect(() => PasswordSchema.parse(DEV_SEED_ACCOUNTS.editor.password)).not.toThrow();
    await expect(bcrypt.compare(DEV_SEED_ACCOUNTS.admin.password, adminRow.password)).resolves.toBe(
      true,
    );

    const coverBytes = await readFile(join(storageDir, 'Cover/seed-work-manga-cover.png'));
    expect(coverBytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const indexRaw = await readFile(
      join(storageDir, 'ExtractNovel/seed-novel/ch-1/index.json'),
      'utf8',
    );
    const parsedBlocks = NovelIndexSchema.parse(JSON.parse(indexRaw));
    expect(parsedBlocks.length).toBe(3);

    const resources = await db.orm.public.Resource.all();
    const totalResourceBytes = resources.reduce((sum, item) => sum + Number(item.size), 0);
    expect(totalResourceBytes).toBeLessThan(512 * 1024);

    await db.orm.public.Feedback.create({ content: '开发者手动新增的来信' });
    const skipped = await seedDevDatabase(db, {
      mode: 'if-empty',
      storageDir,
      bcryptRounds: 4,
      now: fixedNow,
    });
    expect(skipped.status).toBe('skipped');
    expect(await countRows(db.orm.public.Feedback)).toBe(31);

    const resetResult = await seedDevDatabase(db, {
      mode: 'reset',
      storageDir,
      bcryptRounds: 4,
      now: fixedNow,
    });
    expect(resetResult.status).toBe('seeded');
    expect(await countRows(db.orm.public.Feedback)).toBe(30);
    expect(await countRows(db.orm.public.Work)).toBe(32);
    expect(await countRows(db.orm.public.Tag)).toBe(26);
    expect(await countRows(db.orm.public.WorkHourlyMetric)).toBeGreaterThan(150);
  });

  it('北京时间凌晨（00:30+08:00）与上午（09:30+08:00）均精准落入当日且覆盖近 30 天无未来时间戳', async () => {
    const midnightBeijing = new Date('2026-12-06T16:30:00.000Z');
    await seedDevDatabase(db, {
      mode: 'reset',
      bcryptRounds: 4,
      now: midnightBeijing,
    });
    const midnightEvents = await db.orm.public.AnalyticsEvent.select('received_at').all();
    expect(midnightEvents.every((e) => e.received_at.getTime() <= midnightBeijing.getTime())).toBe(
      true,
    );
    const midnightSiteDays = new Set(midnightEvents.map((e) => formatSiteDate(e.received_at)));
    expect(midnightSiteDays.has('2026-12-07')).toBe(true);
    expect(midnightSiteDays.size).toBe(30);

    const morningBeijing = new Date('2026-12-06T01:30:00.000Z');
    await seedDevDatabase(db, {
      mode: 'reset',
      bcryptRounds: 4,
      now: morningBeijing,
    });
    const morningEvents = await db.orm.public.AnalyticsEvent.select('received_at').all();
    expect(morningEvents.every((e) => e.received_at.getTime() <= morningBeijing.getTime())).toBe(
      true,
    );
    const morningSiteDays = new Set(morningEvents.map((e) => formatSiteDate(e.received_at)));
    expect(morningSiteDays.has('2026-12-06')).toBe(true);
    expect(morningSiteDays.size).toBe(30);
  });
});
