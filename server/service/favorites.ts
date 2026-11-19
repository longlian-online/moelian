import type { FavoriteItem, FavoriteListRes } from '#shared/dto/web/favorites';
import type { HistoryListReq } from '#shared/dto/web/history';
import * as dao from '~/server/repository/favorites';
import { getResourceURL } from '~/server/service/resource';
import { DATA_NOT_EXISTS } from '~/server/types/business_exception';
export { requireHistoryReader as requireFavoriteReader } from './history';

export async function add(readerId: number, workId: number) {
  if (!await dao.add(readerId, workId)) throw new DATA_NOT_EXISTS();
  return { favorited: true };
}
export async function status(readerId: number, workId: number) {
  return { favorited: Boolean(await dao.find(readerId, workId)) };
}
export async function list(readerId: number, input: HistoryListReq, baseUrl: string): Promise<FavoriteListRes> {
  const { rows, total } = await dao.list(readerId, input);
  const list: FavoriteItem[] = rows.map((row) => {
    const common = { workId: row.work_id, createdAt: row.created_at.toISOString() };
    const work = row.Work;
    if (work.status !== 'Enable' || work.deleted_at) return { ...common, availability: 'unavailable', work: null };
    return { ...common, availability: 'available', work: {
      title: work.title, author: work.author, type: work.content_type === 'Manga' ? 'manga' : 'novel',
      coverUrl: getResourceURL(work.Cover, baseUrl, 'Cover'),
    } };
  });
  return { list, total, page: input.page, pageSize: input.pageSize };
}
export async function remove(readerId: number, workId: number) { await dao.remove(readerId, workId); return null; }
export async function clear(readerId: number) { await dao.clear(readerId); return null; }
