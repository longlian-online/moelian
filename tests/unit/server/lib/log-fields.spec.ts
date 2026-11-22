import { describe, expect, it } from 'vitest';

import { sanitizeLogValue } from '~/server/lib/log-fields';

const SENSITIVE_PATTERN = /private|user:pass/;

describe('日志字段脱敏', () => {
  it.each([
    'Authorization: Bearer private-token',
    'authorization=bearer\tprivate-token',
    'Bearer private-token',
  ])('完整过滤文本中的 Bearer 凭据：%s', (message) => {
    const result = sanitizeLogValue({ message, error: new Error(message) });
    expect(JSON.stringify(result)).not.toContain('private-token');
    expect(JSON.stringify(result)).toContain('[REDACTED]');
  });

  it('递归过滤凭据、请求体及带签名链接', () => {
    const result = sanitizeLogValue({
      authorization: 'Bearer private',
      metadata: { secretKey: 'private', password: 'private', count: 2 },
      body: { username: 'private' },
      message: 'failed https://user:pass@example.com/file?sign=private',
    });
    expect(JSON.stringify(result)).not.toMatch(SENSITIVE_PATTERN);
    expect(result).toMatchObject({ metadata: { count: 2 }, body: '[REDACTED]' });
  });

  it('保留异常堆栈并处理循环引用', () => {
    const metadata: Record<string, unknown> = { error: new Error('token=private') };
    metadata.self = metadata;
    const result = sanitizeLogValue(metadata);
    expect(result).toMatchObject({
      error: { name: 'Error', message: 'token=[REDACTED]', stack: expect.any(String) as unknown },
      self: '[Circular]',
    });
    expect(JSON.stringify(result)).not.toContain('private');
  });
});
