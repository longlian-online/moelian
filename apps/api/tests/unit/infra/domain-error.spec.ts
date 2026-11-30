import { ORPCError } from '@orpc/server';
import { describe, expect, it } from 'vitest';

import { DOMAIN_ERRORS, ERROR_STATUS_MAP } from '@moelian/contracts/errors';

import { AppDomainError, toOrpcError } from '../../../src/infra/orpc/domain-error.ts';

describe('AppDomainError & toOrpcError', () => {
  it('按契约默认文案与 ERROR_STATUS_MAP 构造领域错误', () => {
    const conflict = new AppDomainError('WORK_TITLE_CONFLICT');
    expect(conflict.code).toBe('WORK_TITLE_CONFLICT');
    expect(conflict.status).toBe(409);
    expect(conflict.message).toBe(DOMAIN_ERRORS.WORK_TITLE_CONFLICT.message);

    const expired = new AppDomainError('UPLOAD_BATCH_EXPIRED', '批次已失效');
    expect(expired.status).toBe(410);
    expect(expired.message).toBe('批次已失效');
  });

  it('准确转换为 ORPCError 并保留错误码、消息与上下文数据', () => {
    const domainError = new AppDomainError('INVALID_CREDENTIALS', undefined, {
      data: { attemptsRemaining: 3 },
    });
    const orpcError = toOrpcError(domainError);

    expect(orpcError).toBeInstanceOf(ORPCError);
    expect(orpcError.code).toBe('INVALID_CREDENTIALS');
    expect(orpcError.message).toBe(DOMAIN_ERRORS.INVALID_CREDENTIALS.message);
    expect(orpcError.data).toEqual({ attemptsRemaining: 3 });
    expect(ERROR_STATUS_MAP[orpcError.code]).toBe(401);
  });
});
