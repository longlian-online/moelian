import { createHash } from 'node:crypto';

import type { H3Event } from 'h3';
import { setResponseStatus } from 'h3';
import { z } from 'zod';

import { BusinessException } from '#server/types/business_exception';
import { ErrorMap } from '#shared/errors';
import type { Prisma } from '~~/generated/prisma/client';

const requestIdSchema = z.uuid();

export const runIdempotentWrite = async (
  event: H3Event,
  scope: string,
  payload: ReadonlyArray<Prisma.InputJsonValue | null>,
  write: (tx?: Prisma.TransactionClient) => Promise<null>,
): Promise<null> => {
  const key = getHeader(event, 'Idempotency-Key');
  if (key === undefined) return write();

  const parsed = requestIdSchema.safeParse(key);
  if (!parsed.success) {
    setResponseStatus(event, 400);
    throw new BusinessException(ErrorMap.PARAMS_ERROR.code, '请求 ID 必须是 UUID');
  }

  const requestId = parsed.data.toLowerCase();
  const fingerprint = createHash('sha256').update(JSON.stringify(payload)).digest('hex');

  return useDB().$transaction(async (tx) => {
    // 同一请求的重试等待首次事务结束，事务提交或回滚时自动释放锁。
    const lockKey = JSON.stringify([scope, requestId]);
    // cspell:ignore xact hashtextextended
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0)) IS NULL`;
    const existing = await tx.idempotentWrite.findUnique({
      where: { scope_request_id: { scope, request_id: requestId } },
    });
    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        setResponseStatus(event, 409);
        const { code, message } = ErrorMap.REQUEST_ID_CONFLICT;
        throw new BusinessException(code, message);
      }
      return null;
    }

    await write(tx);
    await tx.idempotentWrite.create({
      data: { scope, request_id: requestId, fingerprint },
    });
    return null;
  });
};
