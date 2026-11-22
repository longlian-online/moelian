const allowedAttributes = new Set([
  'http.request.method',
  'http.route',
  'http.response.status_code',
  'app.outcome',
  'app.business_code',
  'request_id',
  'db.system',
  'db.system.name',
  'db.operation',
  'db.operation.name',
  'db.collection.name',
  'db.namespace',
  'model',
  'method',
]);

// 链路导出不经过 Winston 脱敏，单独使用白名单，排除 SQL、参数和连接凭据。
export function safeSpan(span) {
  const events = [];
  for (const event of span.events) {
    if (event.name === 'exception') {
      events.push({
        ...event,
        attributes: { 'exception.message': '执行失败，详见关联日志' },
      });
    }
  }
  return {
    name: span.name,
    kind: span.kind,
    spanContext: () => span.spanContext(),
    parentSpanContext: span.parentSpanContext,
    startTime: span.startTime,
    endTime: span.endTime,
    duration: span.duration,
    resource: span.resource,
    instrumentationScope: span.instrumentationScope,
    ended: span.ended,
    droppedAttributesCount: span.droppedAttributesCount,
    droppedEventsCount: span.droppedEventsCount,
    droppedLinksCount: span.droppedLinksCount,
    status: { code: span.status.code },
    attributes: Object.fromEntries(
      Object.entries(span.attributes).filter(([key]) => allowedAttributes.has(key)),
    ),
    events,
    links: span.links.map((link) => ({ ...link, attributes: {} })),
  };
}

export function safeTraceExporter(exporter) {
  return {
    export: (spans, callback) => exporter.export(spans.map(safeSpan), callback),
    shutdown: () => exporter.shutdown(),
    forceFlush: () => exporter.forceFlush?.() ?? Promise.resolve(),
  };
}
