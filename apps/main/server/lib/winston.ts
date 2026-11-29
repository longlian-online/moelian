import { context, isSpanContextValid, trace } from '@opentelemetry/api';
import { OpenTelemetryTransportV3 } from '@opentelemetry/winston-transport';
import { useEvent } from 'nitropack/runtime';
import { createLogger, format, transports } from 'winston';

import { requestLogFields, sanitizeLogValue } from './log-fields';

const enrich = format((info) => {
  try {
    Object.assign(info, requestLogFields(useEvent()));
  } catch {
    // 应用启动和后台任务没有 Nitro 请求上下文。
  }
  const spanContext = trace.getSpanContext(context.active());
  if (spanContext && isSpanContextValid(spanContext)) {
    info.trace_id = spanContext.traceId;
    info.span_id = spanContext.spanId;
  }
  // 对可序列化字段脱敏，同时保留 Winston 内部使用的 Symbol 键。
  Object.assign(info, sanitizeLogValue(info));
  return info;
});

const logger = createLogger({
  level: 'info',
  format: format.combine(format.errors({ stack: true }), enrich(), format.timestamp()),
  transports: [new transports.Console({ format: format.json() }), new OpenTelemetryTransportV3()],
});

export default logger;
