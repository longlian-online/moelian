import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import { KvConfigService } from '#infra/kv-config/kv-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import type { DbClient } from '@moelian/db';

const SampleConfigSchema = z.strictObject({
  enabled: z.boolean(),
  limit: z.number().int().positive(),
});

const DEFAULT_SAMPLE = { enabled: true, limit: 10 };

interface ConfigRow {
  key: string;
  value: unknown;
  version: number;
  note: string;
  operator_id: number | null;
  updated_at: Date;
}

interface HistoryRow {
  config_key: string;
  version: number;
  value: unknown;
  note: string;
  operator_id: number | null;
  created_at: Date;
}

const createMockDeps = () => {
  const rows = new Map<string, ConfigRow>();
  const histories: Array<HistoryRow> = [];

  const db = {
    appConfig: {
      findUnique: vi.fn<
        (args: {
          where: { key: string };
        }) => Promise<(ConfigRow & { operator: { nickname: string } | null }) | null>
      >(async ({ where }) => {
        const row = rows.get(where.key);
        return row ? { ...row, operator: row.operator_id ? { nickname: '管理员' } : null } : null;
      }),
      upsert: vi.fn<
        (args: {
          where: { key: string };
          create: Omit<ConfigRow, 'updated_at'>;
          update: Omit<ConfigRow, 'key' | 'updated_at'>;
        }) => Promise<ConfigRow & { operator: { nickname: string } | null }>
      >(async ({ where, create, update }) => {
        const now = new Date();
        const existing = rows.get(where.key);
        const next: ConfigRow = existing
          ? { ...existing, ...update, updated_at: now }
          : { ...create, updated_at: now };
        rows.set(where.key, next);
        return { ...next, operator: next.operator_id ? { nickname: '管理员' } : null };
      }),
    },
    appConfigHistory: {
      create: vi.fn<(args: { data: Omit<HistoryRow, 'created_at'> }) => Promise<HistoryRow>>(
        async ({ data }) => {
          const item: HistoryRow = { ...data, created_at: new Date() };
          histories.push(item);
          return item;
        },
      ),
      findUnique: vi.fn<
        (args: {
          where: { config_key_version: { config_key: string; version: number } };
        }) => Promise<HistoryRow | null>
      >(
        async ({ where }) =>
          histories.find(
            (h) =>
              h.config_key === where.config_key_version.config_key &&
              h.version === where.config_key_version.version,
          ) ?? null,
      ),
      findMany: vi.fn<
        (args: {
          where: { config_key: string };
        }) => Promise<Array<HistoryRow & { operator: { nickname: string } | null }>>
      >(async ({ where }) => {
        const matched = histories
          .filter((h) => h.config_key === where.config_key)
          .toSorted((a, b) => b.version - a.version);
        return matched.map((h) => ({
          config_key: h.config_key,
          version: h.version,
          value: h.value,
          note: h.note,
          operator_id: h.operator_id,
          created_at: h.created_at,
          operator: h.operator_id ? { nickname: '管理员' } : null,
        }));
      }),
      count: vi.fn<(args: { where: { config_key: string } }) => Promise<number>>(
        async ({ where }) => histories.filter((h) => h.config_key === where.config_key).length,
      ),
    },
    $transaction: vi.fn<(fn: (tx: unknown) => Promise<unknown>) => Promise<unknown>>(async (fn) =>
      fn(db),
    ),
  } as unknown as DbClient;

  const appConfig = { redis: { keyPrefix: 'moelian' } } as AppConfigService;
  const logger = {
    warn: vi.fn<(...args: Array<unknown>) => void>(),
  } as unknown as AppLoggerService;

  return { db, appConfig, logger };
};

describe('KvConfigService', () => {
  it('空库读取返回默认值与 null 版本，写入后版本递增并留存历史', async () => {
    const { db, appConfig, logger } = createMockDeps();
    const service = new KvConfigService(db, null, appConfig, logger);

    const initial = await service.get('demo.cfg', SampleConfigSchema, DEFAULT_SAMPLE);
    expect(initial).toEqual({ version: null, value: DEFAULT_SAMPLE });

    const v1 = await service.set(
      'demo.cfg',
      { enabled: false, limit: 25 },
      { schema: SampleConfigSchema, note: '首次调整', operatorId: 1 },
    );
    expect(v1.version).toBe(1);
    expect(v1.value).toEqual({ enabled: false, limit: 25 });
    expect(v1.operatorNickname).toBe('管理员');

    const v2 = await service.set(
      'demo.cfg',
      { enabled: true, limit: 50 },
      { schema: SampleConfigSchema, note: '二次调整', operatorId: 1 },
    );
    expect(v2.version).toBe(2);

    const history = await service.listHistory('demo.cfg', SampleConfigSchema, DEFAULT_SAMPLE, {
      page: 1,
      limit: 10,
    });
    expect(history.total).toBe(2);
    expect(history.items.map((item) => [item.version, item.isActive])).toEqual([
      [2, true],
      [1, false],
    ]);

    const rolled = await service.rollback('demo.cfg', 1, {
      schema: SampleConfigSchema,
      defaultValue: DEFAULT_SAMPLE,
      operatorId: 1,
    });
    expect(rolled.version).toBe(3);
    expect(rolled.value).toEqual({ enabled: false, limit: 25 });
    expect(rolled.note).toBe('回滚至 v1');
  });

  it('回滚不存在的版本时抛出 NOT_FOUND', async () => {
    const { db, appConfig, logger } = createMockDeps();
    const service = new KvConfigService(db, null, appConfig, logger);

    await expect(
      service.rollback('demo.cfg', 99, {
        schema: SampleConfigSchema,
        defaultValue: DEFAULT_SAMPLE,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
