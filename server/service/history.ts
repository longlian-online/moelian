import type { H3Event } from 'h3';
import type { HistoryItem, HistoryListReq, HistoryListRes } from '#shared/dto/web/history';
import { requireCurrentReader } from '~/server/service/reader-session-state';
import * as dao from '~/server/repository/history';
import { getResourceURL } from '~/server/service/resource';
import { DATA_NOT_EXISTS } from '~/server/types/business_exception';

// 所有 history 入口共用：严格区分 reader/admin，即使数值 ID 相同也不能串号。
export async function requireHistoryReader(event: H3Event) {
  const reader = await requireCurrentReader(event);
  return reader.id;
}

export async function recordView(readerId: number, workId: number): Promise<null> {
  if (!await dao.recordView(readerId, workId)) throw new DATA_NOT_EXISTS();
  return null;
}
async function toItem(row: dao.HistoryRow, baseUrl: string): Promise<HistoryItem> {
  const common = { workId: row.work_id, lastViewedAt: row.last_viewed_at.toISOString() };
  const work = row.Work;
  if (work.status !== 'Enable' || work.deleted_at) return { ...common, availability: 'unavailable', work: null };
  return {
    ...common, availability: 'available',
    work: {
      title: work.title, author: work.author,
      type: work.content_type === 'Manga' ? 'manga' : 'novel',
      coverUrl: getResourceURL(work.Cover, baseUrl, 'Cover'),
    },
  };
}
export async function list(readerId: number, input: HistoryListReq, baseUrl: string): Promise<HistoryListRes> {
  const { rows, total } = await dao.list(readerId, input);
  return { list: await Promise.all(rows.map((row) => toItem(row, baseUrl))), total, page: input.page, pageSize: input.pageSize };
}
export async function find(readerId: number, workId: number, baseUrl: string): Promise<HistoryItem | null> {
  const row = await dao.find(readerId, workId);
  return row ? toItem(row, baseUrl) : null;
}
export async function remove(readerId: number, workId: number): Promise<null> {
  await dao.remove(readerId, workId);
  return null;
}
export async function clear(readerId: number): Promise<null> {
  await dao.clear(readerId);
  return null;
}
