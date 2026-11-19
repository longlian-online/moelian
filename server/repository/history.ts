import type { Prisma } from '_db';
import type { HistoryListReq } from '#shared/dto/web/history';

const selection = {
  work_id: true,
  last_viewed_at: true,
  Work: { select: { title: true, author: true, content_type: true, status: true, deleted_at: true, Cover: true } },
} satisfies Prisma.ReaderHistorySelect;
export type HistoryRow = Prisma.ReaderHistoryGetPayload<{ select: typeof selection }>;

export const recordView = (readerId: number, workId: number) => useDB().$transaction(async (tx) => {
  const work = await tx.work.findFirst({
    where: { id: workId, status: 'Enable', deleted_at: null }, select: { id: true },
  });
  if (!work) return false;
  await tx.readerHistory.upsert({
    where: { reader_id_work_id: { reader_id: readerId, work_id: workId } },
    create: { reader_id: readerId, work_id: workId },
    update: { last_viewed_at: new Date() },
    select: { id: true },
  });
  return true;
});
const whereFor = (readerId: number, type: HistoryListReq['type']): Prisma.ReaderHistoryWhereInput => ({
  reader_id: readerId,
  ...(type === 'all' ? {} : { Work: { content_type: type === 'manga' ? 'Manga' : 'Novel' } }),
});
export const list = async (readerId: number, input: HistoryListReq) => {
  const where = whereFor(readerId, input.type);
  const [rows, total] = await useDB().$transaction([
    useDB().readerHistory.findMany({
      where, select: selection,
      orderBy: [{ last_viewed_at: 'desc' }, { id: 'desc' }],
      skip: (input.page - 1) * input.pageSize, take: input.pageSize,
    }),
    useDB().readerHistory.count({ where }),
  ], { isolationLevel: 'RepeatableRead' });
  return { rows, total };
};
export const find = (readerId: number, workId: number) => useDB().readerHistory.findUnique({
  where: { reader_id_work_id: { reader_id: readerId, work_id: workId } }, select: selection,
});
export const remove = (readerId: number, workId: number) => useDB().readerHistory.deleteMany({
  where: { reader_id: readerId, work_id: workId },
});
export const clear = (readerId: number) => useDB().readerHistory.deleteMany({ where: { reader_id: readerId } });
