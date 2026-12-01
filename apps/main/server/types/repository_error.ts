/**
 * 仓储层事务冲突：只携带原因码，由 service 层翻译成业务异常。
 * 必须抛出而非返回，才能触发 Prisma 交互式事务回滚已执行的写入。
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
