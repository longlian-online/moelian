import { PGlite } from '@electric-sql/pglite';
import { createPgConfig } from '@electric-sql/pglite/node-postgres';
import type { Attributes, Span, SpanOptions, Tracer } from '@opentelemetry/api';
import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDbOtelMiddleware } from '#infra/db/db-otel.middleware.ts';
import type { DbClient } from '@moelian/db';
import { createPrismaClient } from '@moelian/db';
import { listMigrationNames, readMigrationSql } from '@moelian/db/migrations';

interface RecordedSpan {
  name: string;
  kind: SpanKind | undefined;
  attributes: Record<string, unknown>;
  status: { code: SpanStatusCode } | undefined;
  ended: boolean;
}

const patchPgliteParse = (pgConfig: ReturnType<typeof createPgConfig>): void => {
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

describe('createDbOtelMiddleware（Prisma 8 SqlMiddleware + PGlite）', () => {
  let pg: PGlite;
  let db: DbClient;
  let spans: Array<RecordedSpan> = [];
  let recording = true;
  let tracerSpy: { mockRestore: () => void };

  beforeAll(async () => {
    const fakeTracer = {
      startSpan(name: string, options?: SpanOptions): Span {
        const record: RecordedSpan = {
          name,
          kind: options?.kind,
          attributes: { ...options?.attributes },
          status: undefined,
          ended: false,
        };
        const isRecording = recording;
        if (isRecording) {
          spans.push(record);
        }
        const spanStub = {
          isRecording: () => isRecording,
          updateName(nextName: string) {
            record.name = nextName;
            return spanStub;
          },
          setAttribute(key: string, value: Attributes[string]) {
            record.attributes[key] = value;
            return spanStub;
          },
          setStatus(status: { code: SpanStatusCode }) {
            record.status = status;
            return spanStub;
          },
          end() {
            record.ended = true;
          },
        };
        return spanStub as unknown as Span;
      },
    } as unknown as Tracer;

    tracerSpy = vi.spyOn(trace, 'getTracer').mockReturnValue(fakeTracer);

    pg = new PGlite();
    for (const name of await listMigrationNames()) {
      await pg.exec(await readMigrationSql(name));
    }
    const pgConfig = createPgConfig(pg);
    patchPgliteParse(pgConfig);
    db = createPrismaClient(
      {
        host: pgConfig.host,
        port: pgConfig.port,
        user: pgConfig.user,
        password: pgConfig.password,
        database: pgConfig.database,
        max: 1,
        // @ts-expect-error -- PGlite createPgConfig 注入的虚拟连接构造器不在 @types/pg 公开类型内
        connection: pgConfig.connection,
      },
      { middleware: [createDbOtelMiddleware()] },
    );
  }, 30_000);

  beforeEach(() => {
    spans = [];
    recording = true;
  });

  afterAll(async () => {
    await db.close();
    await pg.close();
    tracerSpy.mockRestore();
  });

  it('记录语句与事务 span、返回行数，且绝不把绑定参数值写入 db.query.text', async () => {
    const secretContent = 'secret-feedback-body-should-never-leak-into-span';
    const secretContact = 'private-reader@example.com';

    await db.transaction(async (tx) => {
      await tx.orm.public.Feedback.create({
        content: secretContent,
        contact: secretContact,
      });
      const rows = await tx.orm.public.Feedback.select('id').all();
      expect(rows.length).toBeGreaterThanOrEqual(1);
    });

    const txSpan = spans.find((item) => item.name === 'postgresql TRANSACTION');
    expect(txSpan).toBeDefined();
    expect(txSpan?.ended).toBe(true);
    expect(txSpan?.kind).toBe(SpanKind.CLIENT);
    expect(txSpan?.attributes['db.system.name']).toBe('postgresql');

    const insertSpan = spans.find((item) => item.attributes['db.operation.name'] === 'INSERT');
    expect(insertSpan).toBeDefined();
    expect(insertSpan?.name).toBe('postgresql INSERT');
    expect(insertSpan?.ended).toBe(true);
    expect(String(insertSpan?.attributes['db.query.text'])).not.toContain(secretContent);
    expect(String(insertSpan?.attributes['db.query.text'])).not.toContain(secretContact);

    const selectSpan = spans.find((item) => item.attributes['db.operation.name'] === 'SELECT');
    expect(selectSpan).toBeDefined();
    expect(selectSpan?.ended).toBe(true);
    expect(selectSpan?.attributes['db.response.returned_rows']).toBeGreaterThanOrEqual(1);
  });

  it('语句执行失败时标记 SpanStatusCode.ERROR 并正常结束 span，非采样 span 静默跳过', async () => {
    await expect(
      db.query(
        db.raw.sql`SELECT * FROM "NonExistentTableForOtelErrorTest"`
          .returnsRow({ id: 'pg/int4@1' })
          .build(),
      ),
    ).rejects.toThrow('NonExistentTableForOtelErrorTest');

    const failedSpan = spans.find((item) => item.attributes['db.operation.name'] === 'SELECT');
    expect(failedSpan).toBeDefined();
    expect(failedSpan?.status?.code).toBe(SpanStatusCode.ERROR);
    expect(failedSpan?.ended).toBe(true);

    spans = [];
    recording = false;
    const rows = await db.query(db.raw.sql`SELECT 1 AS ok`.returnsRow({ ok: 'pg/int4@1' }).build());
    expect(rows).toEqual([{ ok: 1 }]);
    expect(spans).toHaveLength(0);
  });
});
