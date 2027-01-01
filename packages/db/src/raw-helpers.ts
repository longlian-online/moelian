import type {
  Expression,
  RawSqlInterpolation,
  ScopeField,
} from '@prisma/orm-family-sql/relational-core/expression';
import { ParamRef, RawExpr } from '@prisma/orm-postgres/relational-core/ast';
import { param } from '@prisma/orm-postgres/runtime';

import { staticDb } from './contract.ts';

export type SqlFragment = Expression<ScopeField>;

export const pgDateParam = (value: Date): ParamRef =>
  param(value, { codecId: 'pg/timestamptz-date@1' });

export const pgUuidParam = (value: string): ParamRef => param(value, { codecId: 'pg/uuid@1' });

export const pgIntArrayParam = (values: ReadonlyArray<number>): ParamRef =>
  ParamRef.of(values, { codec: { codecId: 'pg/int4@1', many: true } });

export const pgTextArrayParam = (values: ReadonlyArray<string | null>): ParamRef =>
  ParamRef.of(values, { codec: { codecId: 'pg/text@1', many: true } });

export const pgJsonbParam = (value: unknown): ParamRef => param(value, { codecId: 'pg/jsonb@1' });

const PG_IDENT_RE = /^[a-z_]\w*$/i;

export const pgIdent = (name: string): SqlFragment => {
  if (!PG_IDENT_RE.test(name)) {
    throw new Error(`非法 PostgreSQL 标识符: ${name}`);
  }
  const node = new RawExpr({
    parts: [`"${name}"`],
    returns: { codecId: 'pg/text@1', nullable: false },
  });
  return {
    returnType: { codecId: 'pg/text@1', nullable: false },
    buildAst: () => node,
  };
};

export const EMPTY_SQL: SqlFragment = staticDb.raw.sql``.returns('pg/text@1');

export const sqlFragment = (
  strings: TemplateStringsArray,
  ...values: Array<RawSqlInterpolation>
): SqlFragment => staticDb.raw.sql(strings, ...values).returns('pg/text@1');

export const joinSql = (items: ReadonlyArray<SqlFragment>, separator = ', '): SqlFragment => {
  if (items.length === 0) return EMPTY_SQL;
  const parts: Array<string | ReturnType<SqlFragment['buildAst']>> = [];
  for (let index = 0; index < items.length; index += 1) {
    if (index > 0) {
      parts.push(separator);
    }
    const item = items[index];
    if (item !== undefined) {
      parts.push(item.buildAst());
    }
  }
  const node = new RawExpr({
    parts,
    returns: { codecId: 'pg/text@1', nullable: false },
  });
  return {
    returnType: { codecId: 'pg/text@1', nullable: false },
    buildAst: () => node,
  };
};
