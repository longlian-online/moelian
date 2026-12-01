import { describe, expect, it } from 'vitest';

import { redactText, sanitizeLogValue } from '../../../src/infra/observability/log-sanitizer.ts';

describe('log sanitizer', () => {
  it('脱敏常见凭据键、URL 凭据与查询参数、Bearer 令牌', () => {
    const sanitized = sanitizeLogValue({
      username: 'editor',
      password: 'secret-value',
      authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
      cookie: 'moelian_refresh=abc',
      note: 'visit https://user:pass@example.com/path?token=123 with Bearer xyz987',
      body: { sensitive: true },
    });

    expect(sanitized).toEqual({
      username: 'editor',
      password: '[REDACTED]',
      authorization: '[REDACTED]',
      cookie: '[REDACTED]',
      note: 'visit https://[REDACTED]@example.com/path?[REDACTED] with Bearer [REDACTED]',
      body: '[REDACTED]',
    });
    expect(redactText('token=my-secret-value')).toBe('token=[REDACTED]');
  });

  it('正确处理循环引用、深度截断、BigInt 与 Error', () => {
    const cyclic: Record<string, unknown> = { ok: true, count: 42n };
    cyclic.self = cyclic;

    const sanitized = sanitizeLogValue(cyclic) as Record<string, unknown>;
    expect(sanitized.count).toBe('42');
    expect(sanitized.self).toBe('[Circular]');

    const errorWithSecret = new Error(
      'failed for https://api.example.com/upload?signature=abc with Bearer top-secret-jwt',
    );
    errorWithSecret.stack =
      'Error: Authorization: Bearer header-secret-jwt | token Bearer stack-secret-jwt\n    at callApi (https://user:pass@api.example.com/x?token=999:1:1)';

    const errorSanitized = sanitizeLogValue(errorWithSecret) as Record<string, unknown>;
    expect(errorSanitized.name).toBe('Error');
    expect(errorSanitized.message).toBe(
      'failed for https://api.example.com/upload?[REDACTED] with Bearer [REDACTED]',
    );
    expect(errorSanitized.stack).toContain('Authorization: [REDACTED]');
    expect(errorSanitized.stack).toContain('Bearer [REDACTED]');
    expect(errorSanitized.stack).not.toContain('header-secret-jwt');
    expect(errorSanitized.stack).not.toContain('stack-secret-jwt');
    expect(errorSanitized.stack).not.toContain('user:pass');
    expect(errorSanitized.stack).not.toContain('token=999');
  });
});
