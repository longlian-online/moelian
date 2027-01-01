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

/** 基于 Prisma 8 原生 SqlMiddleware 的 OTel 追踪中间件，仅记录参数化 SQL 模板而不落绑定参数。 */
export const createDbOtelMiddleware = (): SqlMiddleware => {
  const tracer = trace.getTracer('moelian-api');
  const activeSpans = new WeakMap<SqlMiddlewareContext, Span>();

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
        activeSpans.set(ctx, span);
      }
      return Promise.resolve();
    },
    beforeEncode(plan: SqlExecutionPlan, ctx: SqlMiddlewareContext): void {
      const span = activeSpans.get(ctx);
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
      const span = activeSpans.get(ctx);
      if (!span) {
        return Promise.resolve();
      }
      activeSpans.delete(ctx);

      if (result.outcome === 'failed') {
        span.setStatus({ code: SpanStatusCode.ERROR });
      }
      if (result.kind === 'statement' && result.returns === 'rows') {
        span.setAttribute('db.response.returned_rows', result.rowCount);
      }
      span.end();
      return Promise.resolve();
    },
  };
};
