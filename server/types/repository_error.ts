/**
 * 仓储层在事务内检测到的冲突。
 *
 * 只携带原因码，不携带面向用户的文案；由 service 层翻译成业务异常。
 * 必须用抛出（而不是返回值）表达，才能让 Prisma 交互式事务回滚已执行的写入。
 */
export class RepositoryConflict<R extends string = string> extends Error {
  constructor(public readonly reason: R) {
    super(reason);
    this.name = 'RepositoryConflict';
  }
}

const isConflictReason = <R extends string>(
  errors: Record<R, () => Error>,
  reason: unknown,
): reason is R => typeof reason === 'string' && Object.hasOwn(errors, reason);

/** 把仓储冲突按原因码翻译成业务异常；未登记的原因与其他错误原样抛出。 */
export const translateConflict = async <R extends string, T>(
  work: Promise<T>,
  errors: Record<R, () => Error>,
): Promise<T> => {
  try {
    return await work;
  } catch (error) {
    if (error instanceof RepositoryConflict && isConflictReason(errors, error.reason))
      throw errors[error.reason]();
    throw error;
  }
};
