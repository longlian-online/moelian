import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { AppConfigsService } from '#modules/app-configs/app-configs.service.ts';
import type { DbClient } from '@moelian/db';

const SampleConfigSchema = z.strictObject({
  enabled: z.boolean(),
  limit: z.number().int().positive(),
});

const DEFAULT_SAMPLE = { enabled: true, limit: 10 };

interface ConfigRow {
  id: number;
  key: string;
  version: number;
  value: unknown;
  note: string;
  operator_id: number | null;
  created_at: Date;
}

const withOperator = (row: ConfigRow) => ({
  id: row.id,
  key: row.key,
  version: row.version,
  value: row.value,
  note: row.note,
  operator_id: row.operator_id,
  created_at: row.created_at,
  operator: row.operator_id ? { nickname: '管理员' } : null,
});

const createMockDeps = () => {
  const rows: Array<ConfigRow> = [];

  const db = {
    appConfig: {
      findFirst: vi.fn<
        (args: { where: { key: string } }) => Promise<ReturnType<typeof withOperator> | null>
      >(async ({ where }) => {
        const latest = rows
          .filter((row) => row.key === where.key)
          .toSorted((a, b) => b.version - a.version)[0];
        return latest ? withOperator(latest) : null;
      }),
      findUnique: vi.fn<
        (args: {
          where: { key_version: { key: string; version: number } };
        }) => Promise<ConfigRow | null>
      >(
        async ({ where }) =>
          rows.find(
            (row) => row.key === where.key_version.key && row.version === where.key_version.version,
          ) ?? null,
      ),
      create: vi.fn<
        (args: {
          data: Omit<ConfigRow, 'id' | 'created_at'>;
        }) => Promise<ReturnType<typeof withOperator>>
      >(async ({ data }) => {
        const row: ConfigRow = {
          id: rows.length + 1,
          ...data,
          created_at: new Date(),
        };
        rows.push(row);
        return withOperator(row);
      }),
      findMany: vi.fn<
        (args: { where: { key: string } }) => Promise<Array<ReturnType<typeof withOperator>>>
      >(async ({ where }) =>
        rows
          .filter((row) => row.key === where.key)
          .toSorted((a, b) => b.version - a.version)
          .map((row) => withOperator(row)),
      ),
      count: vi.fn<(args: { where: { key: string } }) => Promise<number>>(
        async ({ where }) => rows.filter((row) => row.key === where.key).length,
      ),
    },
    $transaction: vi.fn<(fn: (tx: unknown) => Promise<unknown>) => Promise<unknown>>(async (fn) =>
      fn(db),
    ),
  } as unknown as DbClient;

  const envConfig = { redis: { keyPrefix: 'moelian' } } as AppConfigService;
  const logger = {
    warn: vi.fn<(...args: Array<unknown>) => void>(),
  } as unknown as AppLoggerService;

  return { db, envConfig, logger };
};

describe('AppConfigsService', () => {
  it('空库读取返回默认值与 null 版本，写入后按单表版本递增追加快照', async () => {
    const { db, envConfig, logger } = createMockDeps();
    const service = new AppConfigsService(db, null, envConfig, logger);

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
    const { db, envConfig, logger } = createMockDeps();
    const service = new AppConfigsService(db, null, envConfig, logger);

    await expect(
      service.rollback('demo.cfg', 99, {
        schema: SampleConfigSchema,
        defaultValue: DEFAULT_SAMPLE,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
