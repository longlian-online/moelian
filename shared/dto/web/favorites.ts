import type { HistoryItem } from './history';
export { HistoryListReq as FavoriteListReq, HistoryWorkParams as FavoriteWorkParams } from './history';
type WithCreatedAt<T> = T extends HistoryItem ? Omit<T, 'lastViewedAt'> & { createdAt: string } : never;
export type FavoriteItem = WithCreatedAt<HistoryItem>;
export type FavoriteListRes = { list: FavoriteItem[]; total: number; page: number; pageSize: number };
