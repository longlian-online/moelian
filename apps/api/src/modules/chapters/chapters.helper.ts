import type { CollectionRowOf, DbClient } from '@moelian/db';

export const createChapterWithWorkFragment = (db: DbClient) =>
  db.orm.public.Chapter.fragment((chapter) =>
    chapter.include('work', (work) =>
      work.select('id', 'title', 'author', 'serial_status', 'content_type'),
    ),
  );

type RawChapterWithWork = CollectionRowOf<
  ReturnType<ReturnType<typeof createChapterWithWorkFragment>>
>;

export type ChapterWithWork = Omit<RawChapterWithWork, 'work'> & {
  work: NonNullable<RawChapterWithWork['work']>;
};

export const createPublicChapterIndexFragment = (db: DbClient) =>
  db.orm.public.Chapter.fragment((chapter) =>
    chapter.select('id', 'title', 'sort_order', 'page_count', 'word_count'),
  );

export type PublicChapterIndexItemRow = CollectionRowOf<
  ReturnType<ReturnType<typeof createPublicChapterIndexFragment>>
>;
