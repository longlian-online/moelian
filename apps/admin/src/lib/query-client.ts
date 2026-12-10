import { QueryClient } from '@tanstack/react-query';
import type { DefaultError, QueryExecuteOptions, QueryKey } from '@tanstack/react-query';

export const createAppQueryClient = (): QueryClient =>
  new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        refetchOnWindowFocus: false,
        staleTime: 30_000,
      },
    },
  });

export const queryClient = createAppQueryClient();

// 非阻塞路由预热：复用 queryClient.query 遵守全局 staleTime，并静默吞错交由页面 useQuery 渲染内联错态。
export const warmQuery = <
  TQueryFnData,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = never,
>(
  client: QueryClient,
  options: QueryExecuteOptions<TQueryFnData, TError, TData, TQueryData, TQueryKey, TPageParam>,
): void => {
  void client.query(options).catch(() => undefined);
};
