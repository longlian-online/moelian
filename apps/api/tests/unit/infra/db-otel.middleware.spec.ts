import { PGlite } from '@electric-sql/pglite';
import type { Attributes, Span, SpanOptions, Tracer } from '@opentelemetry/api';
import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDbOtelMiddleware } from '#infra/db/db-otel.middleware.ts';
import type { DbClient } from '@moelian/db';
import { applyMigrationsToPglite, createPglitePrismaClient } from '@moelian/db/testing/pglite';

interface RecordedSpan {
  name: string;
  kind: SpanKind | undefined;
  attributes: Record<string, unknown>;
  status: { code: SpanStatusCode } | undefined;
  ended: boolean;
}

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
    await applyMigrationsToPglite(pg);
    db = createPglitePrismaClient(pg, { middleware: [createDbOtelMiddleware()] });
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

  it('updateAndCount 与 deleteAndCount 记录 db.response.affected_rows 且不泄露绑定参数', async () => {
    const marker = 'otel-stats-marker-never-leak';
    const updatedContact = 'otel-updated-contact-never-leak@example.com';

    await db.orm.public.Feedback.createAndCount([
      { content: marker, contact: 'a@example.com' },
      { content: marker, contact: 'b@example.com' },
    ]);
    spans = [];

    const updatedCount = await db.orm.public.Feedback.where({ content: marker }).updateAndCount({
      contact: updatedContact,
    });
    expect(updatedCount).toBe(2);

    const deletedCount = await db.orm.public.Feedback.where({ content: marker }).deleteAndCount();
    expect(deletedCount).toBe(2);

    const updateSpan = spans.find((item) => item.attributes['db.operation.name'] === 'UPDATE');
    expect(updateSpan).toBeDefined();
    expect(updateSpan?.ended).toBe(true);
    expect(updateSpan?.attributes['db.response.affected_rows']).toBe(2);
    expect(String(updateSpan?.attributes['db.query.text'])).not.toContain(marker);
    expect(String(updateSpan?.attributes['db.query.text'])).not.toContain(updatedContact);

    const deleteSpan = spans.find((item) => item.attributes['db.operation.name'] === 'DELETE');
    expect(deleteSpan).toBeDefined();
    expect(deleteSpan?.ended).toBe(true);
    expect(deleteSpan?.attributes['db.response.affected_rows']).toBe(2);
    expect(String(deleteSpan?.attributes['db.query.text'])).not.toContain(marker);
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
