import { Prisma, Status } from '~~/generated/prisma/client';

const suggestionFields = {
  id: true,
  title: true,
  author: true,
  content_type: true,
  Cover: true,
} satisfies Prisma.WorkSelect;

export const suggestForWeb = async (key: string) =>
  useDB().work.findMany({
    where: {
      status: Status.Enable,
      deleted_at: null,
      OR: [
        { title: { contains: key, mode: 'insensitive' } },
        { author: { contains: key, mode: 'insensitive' } },
      ],
    },
    select: suggestionFields,
    orderBy: { id: 'desc' },
    take: 8,
  });

export const searchRecommendationsForWeb = async () => {
  const db = useDB();
  const selected = await db.$queryRaw<Array<{ id: number }>>(Prisma.sql`
    SELECT "id" FROM "Work"
    WHERE "status" = ${Status.Enable}::"Status" AND "deleted_at" IS NULL
    ORDER BY RANDOM()
    LIMIT ${5}
  `);
  if (!selected.length) return [];
  const list = await db.work.findMany({
    where: {
      id: { in: selected.map((item) => item.id) },
      status: Status.Enable,
      deleted_at: null,
    },
    select: suggestionFields,
  });
  const order = new Map(selected.map((item, index) => [item.id, index]));
  return list.toSorted((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
};
