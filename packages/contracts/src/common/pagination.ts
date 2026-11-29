import { z } from 'zod';

import { createPositiveIntParamSchema, PositiveIntIdParamSchema } from './primitives.ts';

export interface PaginationQueryOptions {
  defaultPage?: number;
  defaultLimit?: number;
  maxLimit?: number;
}

export const createPaginationQuerySchema = (options: PaginationQueryOptions = {}) => {
  const { defaultPage = 1, defaultLimit = 20, maxLimit = 100 } = options;

  return z.object({
    page: PositiveIntIdParamSchema.default(defaultPage),
    limit: createPositiveIntParamSchema(maxLimit).default(defaultLimit),
  });
};

export const createPaginatedSchema = <T extends z.ZodType>(itemSchema: T) =>
  z.object({
    items: z.array(itemSchema),
    total: z.number().int().nonnegative(),
  });
