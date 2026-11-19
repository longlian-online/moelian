import type { Prisma } from '_db';
import type { HistoryListReq } from '#shared/dto/web/history';

const selection = {
  work_id: true, created_at: true,
  Work: { select: { title: true, author: true, content_type: true, status: true, deleted_at: true, Cover: true } },
} satisfies Prisma.ReaderFavoriteSelect;
export type FavoriteRow = Prisma.ReaderFavoriteGetPayload<{ select: typeof selection }>;
export const add = (readerId: number, workId: number) => useDB().$transaction(async (tx) => {
  const work = await tx.work.findFirst({ where: { id: workId, status: 'Enable', deleted_at: null }, select: { id: true } });
  if (!work) return false;
  await tx.readerFavorite.upsert({
    where: { reader_id_work_id: { reader_id: readerId, work_id: workId } },
    create: { reader_id: readerId, work_id: workId }, update: {}, select: { id: true },
  });
  return true;
});
export const list = async (readerId: number, input: HistoryListReq) => {
  const where: Prisma.ReaderFavoriteWhereInput = {
    reader_id: readerId,
    ...(input.type === 'all' ? {} : { Work: { content_type: input.type === 'manga' ? 'Manga' : 'Novel' } }),
  };
  const [rows, total] = await useDB().$transaction([
    useDB().readerFavorite.findMany({ where, select: selection, orderBy: [{ created_at: 'desc' }, { id: 'desc' }], skip: (input.page - 1) * input.pageSize, take: input.pageSize }),
    useDB().readerFavorite.count({ where }),
  ], { isolationLevel: 'RepeatableRead' });
  return { rows, total };
};
export const find = (readerId: number, workId: number) => useDB().readerFavorite.findUnique({
  where: { reader_id_work_id: { reader_id: readerId, work_id: workId } }, select: { id: true },
});
export const remove = (readerId: number, workId: number) => useDB().readerFavorite.deleteMany({ where: { reader_id: readerId, work_id: workId } });
export const clear = (readerId: number) => useDB().readerFavorite.deleteMany({ where: { reader_id: readerId } });
