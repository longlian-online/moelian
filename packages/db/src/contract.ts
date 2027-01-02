import type { SqlMiddleware } from '@prisma/orm-postgres/family-runtime';
import postgresStatic, { contractFromJson } from '@prisma/orm-postgres/static';

import type { Contract, Models } from './generated/prisma8/contract.d.ts';
import contractJson from './generated/prisma8/contract.json' with { type: 'json' };

export type {
  Activity,
  ActivityEndedResult,
  ResultType,
  RuntimeLog,
  Scalars,
  Shape,
} from '@prisma/orm-postgres/components/runtime';
export type { JsonValue } from '@prisma/orm-postgres/contract/types';
export type { SqlMiddleware, SqlMiddlewareContext } from '@prisma/orm-postgres/family-runtime';
export type { CollectionRowOf } from '@prisma/orm-postgres/orm-client';
export { all, and, optionalFilters, or } from '@prisma/orm-postgres/orm-client';

export type SqlExecutionPlan = Parameters<NonNullable<SqlMiddleware['beforeEncode']>>[0];

export type { Contract, Models };

export const contract = contractFromJson<Contract>(contractJson);
export const staticDb = postgresStatic({ contract });
