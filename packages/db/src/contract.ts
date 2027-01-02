import postgresStatic, { contractFromJson } from '@prisma/orm-postgres/static';

import type { Contract, Models } from './generated/prisma8/contract.d.ts';
import contractJson from './generated/prisma8/contract.json' with { type: 'json' };

export { SqlQueryError } from '@prisma/orm-family-sql/errors';
export type { SqlExecutionPlan } from '@prisma/orm-family-sql/relational-core/plan';
export type {
  Activity,
  ActivityEndedResult,
  Scalars,
  Shape,
} from '@prisma/orm-postgres/components/runtime';
export type { JsonValue } from '@prisma/orm-postgres/contract/types';
export type { SqlMiddleware, SqlMiddlewareContext } from '@prisma/orm-postgres/family-runtime';
export { all, and, optionalFilters, or } from '@prisma/orm-postgres/orm-client';
export { param } from '@prisma/orm-postgres/runtime';

export type { Contract, Models };

export const contract = contractFromJson<Contract>(contractJson);
export const staticDb = postgresStatic({ contract });
