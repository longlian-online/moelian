import type { FeedbackListQuery, FeedbackSubmitReq } from '#shared/dto/feedback';

export const createFeedback = async ({ content, contact }: FeedbackSubmitReq) => {
  await useDB().feedback.create({ data: { content, contact }, select: { id: true } });
};

export const listFeedback = async (query: FeedbackListQuery) => {
  const db = useDB();
  const [total, list] = await db.$transaction([
    db.feedback.count(),
    db.feedback.findMany({
      ...pagination(query),
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      select: { id: true, content: true, contact: true, created_at: true },
    }),
  ]);
  return { list, total };
};
