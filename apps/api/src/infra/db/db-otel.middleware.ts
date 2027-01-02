import type { Span } from '@opentelemetry/api';
import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';

import type {
  Activity,
  ActivityEndedResult,
  SqlExecutionPlan,
  SqlMiddleware,
  SqlMiddlewareContext,
} from '@moelian/db';

const SQL_VERB_RE = /^\s*([a-z]+)/i;
const OTEL_SPAN_STATE_KEY = Symbol('moelian-otel-db.span');
const SPAN_SLOT = 'span';

const isSpan = (value: unknown): value is Span =>
  typeof value === 'object' &&
  value !== null &&
  'isRecording' in value &&
  typeof value.isRecording === 'function' &&
  'end' in value &&
  typeof value.end === 'function';

const readActiveSpan = (ctx: SqlMiddlewareContext): Span | undefined => {
  const value = ctx.state(OTEL_SPAN_STATE_KEY)[SPAN_SLOT];
  return isSpan(value) ? value : undefined;
};

/** 基于 Prisma 8 原生 SqlMiddleware 的 OTel 追踪中间件，仅记录参数化 SQL 模板而不落绑定参数。 */
export const createDbOtelMiddleware = (): SqlMiddleware => {
  const tracer = trace.getTracer('moelian-api');

  return {
    name: 'moelian-otel-db',
    familyId: 'sql',
    activityStarted(activity: Activity, ctx: SqlMiddlewareContext): Promise<void> {
      if (activity.kind !== 'statement' && activity.kind !== 'transaction') {
        return Promise.resolve();
      }
      const spanName =
        activity.kind === 'transaction' ? 'postgresql TRANSACTION' : 'postgresql QUERY';
      const span = tracer.startSpan(spanName, {
        kind: SpanKind.CLIENT,
        attributes: {
          'db.system.name': 'postgresql',
        },
      });
      if (span.isRecording()) {
        ctx.state(OTEL_SPAN_STATE_KEY)[SPAN_SLOT] = span;
      }
      return Promise.resolve();
    },
    beforeEncode(plan: SqlExecutionPlan, ctx: SqlMiddlewareContext): void {
      const span = readActiveSpan(ctx);
      if (!span?.isRecording()) {
        return;
      }
      const verb = SQL_VERB_RE.exec(plan.sql)?.[1]?.toUpperCase() ?? 'QUERY';
      span.updateName(`postgresql ${verb}`);
      span.setAttribute('db.operation.name', verb);
      span.setAttribute('db.query.text', plan.sql);
    },
    activityEnded(
      _activity: Activity,
      result: ActivityEndedResult,
      ctx: SqlMiddlewareContext,
    ): Promise<void> {
      const state = ctx.state(OTEL_SPAN_STATE_KEY);
      const span = state[SPAN_SLOT];
      if (!isSpan(span)) {
        return Promise.resolve();
      }
      delete state[SPAN_SLOT];

      if (result.outcome === 'failed') {
        span.setStatus({ code: SpanStatusCode.ERROR });
      }
      if (result.kind === 'statement' && result.returns === 'rows') {
        span.setAttribute('db.response.returned_rows', result.rowCount);
      } else if (
        result.kind === 'statement' &&
        result.returns === 'stats' &&
        result.stats !== undefined
      ) {
        span.setAttribute('db.response.affected_rows', result.stats.affectedRows);
      }
      span.end();
      return Promise.resolve();
    },
  };
};
