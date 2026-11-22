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

export type PageRequest<T> = PageRequestSchema & {
  [K in keyof T]?: T[K];
};

export const EmptyPageResult = () => ({
  list: [],
  total: 0,
});
export const PageResult = <T>(list: Array<T>, total: number) =>
  ({
    list,
    total,
  }) as PageResponse<T>;

export * from './user';
