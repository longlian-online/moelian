// HACK: @prisma/orm-postgres@8.0.1 尚未转发 errors 子路径，暂保留此唯一内部包导入。
import { SqlConnectionError, SqlQueryError } from '@prisma/orm-family-sql/errors';
import { isStructuredError } from '@prisma/orm-postgres/runtime';

export { SqlQueryError };

export const PG_SQLSTATE = {
  RESTRICT_VIOLATION: '23001',
  FOREIGN_KEY_VIOLATION: '23503',
  UNIQUE_VIOLATION: '23505',
  CHECK_VIOLATION: '23514',
} as const;

export const isSqlQueryError = (
  error: unknown,
  sqlState?: string,
  constraint?: string,
): error is SqlQueryError =>
  SqlQueryError.is(error) &&
  (sqlState === undefined || error.sqlState === sqlState) &&
  (constraint === undefined || error.constraint === constraint);

export const isUniqueConstraintError = (
  error: unknown,
  constraint?: string,
): error is SqlQueryError => isSqlQueryError(error, PG_SQLSTATE.UNIQUE_VIOLATION, constraint);

export const isForeignKeyError = (error: unknown, constraint?: string): error is SqlQueryError =>
  isSqlQueryError(error, PG_SQLSTATE.FOREIGN_KEY_VIOLATION, constraint);

export const isCheckConstraintError = (
  error: unknown,
  constraint?: string,
): error is SqlQueryError => isSqlQueryError(error, PG_SQLSTATE.CHECK_VIOLATION, constraint);

export const isRecordNotFoundError = (error: unknown): boolean =>
  isStructuredError(error) && error.code === 'RUNTIME.NO_ROWS';

export const getDbErrorCode = (error: unknown): string | undefined => {
  if (SqlQueryError.is(error) || SqlConnectionError.is(error)) {
    return error.sqlState;
  }
  if (isStructuredError(error)) {
    return error.code;
  }
  return undefined;
};
