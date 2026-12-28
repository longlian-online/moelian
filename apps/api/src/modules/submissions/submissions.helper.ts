import { AppError } from '#infra/errors/app-error.ts';
import { PublishStatus } from '@moelian/db';
import type { Chapter, DbClient, DbTransactionClient, User, Work } from '@moelian/db';

export const assertSubmission: (condition: unknown, message?: string) => asserts condition = (
  condition,
  message = '状态已变更，请刷新后重试',
) => {
  if (!condition) {
    throw new AppError('BAD_REQUEST', message);
  }
};

export const editableWorkWhere = (userId: number) => ({
  submitter_id: userId,
  blocked: false,
  deleted_at: null,
});

export const requireSubmitterAccess = (enabled: boolean | undefined) => {
  if (!enabled) {
    throw new AppError('FORBIDDEN', '当前账号未开通投稿权限');
  }
};

// 送审、上传确认和撤销白名单按同一账号串行。
export const lockSubmitter = async (tx: DbTransactionClient, userId: number) => {
  const [user] = await tx.$queryRaw<Array<Pick<User, 'can_submit'>>>`
    SELECT can_submit FROM "User"
    WHERE id = ${userId} AND deleted_at IS NULL AND status = 'Active' FOR UPDATE
  `;
  requireSubmitterAccess(user?.can_submit);
};

export const assertValidUserId = (userId: number) => {
  assertSubmission(Number.isSafeInteger(userId) && userId > 0);
};

export const hasChanges = (
  work: Pick<Work, 'pending_entry' | 'pending_cover_id'>,
  chapters: Array<Pick<Chapter, 'status' | 'product_id' | 'pending_product_id'>>,
) =>
  work.pending_entry !== null ||
  work.pending_cover_id !== null ||
  chapters.some(
    (chapter) =>
      chapter.pending_product_id !== null ||
      (chapter.status === PublishStatus.Draft && chapter.product_id !== null),
  );

export const runReaderTransaction = <T>(
  db: DbClient,
  userId: number,
  handler: (tx: DbTransactionClient) => Promise<T>,
) => {
  assertValidUserId(userId);
  return db.$transaction(async (tx) => {
    await lockSubmitter(tx, userId);
    return handler(tx);
  });
};
