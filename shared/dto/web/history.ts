import { z } from 'zod';

const workId = z.number().int().positive().max(2147483647);
const queryInteger = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(workId);
export const HistoryViewReq = z.object({ workId }).strict();
export type HistoryViewReq = z.infer<typeof HistoryViewReq>;
export const HistoryWorkParams = z.object({ workId: queryInteger }).strict();
export const HistoryListReq = z.object({
  page: queryInteger.default(1),
  pageSize: queryInteger.pipe(z.number().max(100)).default(20),
  type: z.enum(['all', 'manga', 'novel']).default('all'),
}).strict();
export type HistoryListReq = z.infer<typeof HistoryListReq>;

// 浏览历史不是进度 API。不可用作品不得提供详情、资源或继续阅读目标。
export type HistoryItem = {
  workId: number;
  lastViewedAt: string;
} & ({
  availability: 'available';
  work: { title: string; author: string; type: 'manga' | 'novel'; coverUrl: string };
} | {
  availability: 'unavailable';
  work: null;
});
export type HistoryListRes = {
  list: HistoryItem[];
  total: number;
  page: number;
  pageSize: number;
};
