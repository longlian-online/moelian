const SENSITIVE_KEY =
  /password|passwd|token|authorization|cookie|secret|signature|credential|^params$|^body$|^payload$/i;

export const redactText = (value: string): string =>
  value
    .replace(/((?:https?|rediss?|postgres(?:ql)?):\/\/)[^\s/@]+@/gi, '$1[REDACTED]@')
    .replace(/((?:https?|rediss?|postgres(?:ql)?):\/\/[^\s?#]+)\?\S*/gi, '$1?[REDACTED]')
    .replace(
      /((?:password|passwd|token|secret|authorization|signature)\s*[=:]\s*)(?:Bearer[ \t]+)?[^\s,;"']+/gi,
      '$1[REDACTED]',
    )
    .replace(/\b(Bearer)[ \t]+[^\s,;"']+/gi, '$1 [REDACTED]');

export const sanitizeLogValue = (
  value: unknown,
  depth = 0,
  seen = new WeakSet<object>(),
): unknown => {
  if (typeof value === 'string') return redactText(value);
  if (typeof value === 'bigint') return value.toString();
  if (value === null || typeof value !== 'object') return value;
  if (depth >= 6) return '[Truncated]';
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactText(value.message),
      stack: value.stack ? redactText(value.stack) : undefined,
    };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 100).map((item) => sanitizeLogValue(item, depth + 1, seen));
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      SENSITIVE_KEY.test(key) ? '[REDACTED]' : sanitizeLogValue(item, depth + 1, seen),
    ]),
  );
};
