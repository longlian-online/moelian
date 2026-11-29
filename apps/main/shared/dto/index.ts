import { z } from 'zod';

export interface PageResponse<T> {
  list: Array<T>;
  total: number;
}

export const PageRequestSchema = z.object({
  page: z.coerce.number().min(1),
  limit: z.coerce.number().min(1).max(100),
});

export type PageRequestSchema = z.infer<typeof PageRequestSchema>;

export * from './user';
