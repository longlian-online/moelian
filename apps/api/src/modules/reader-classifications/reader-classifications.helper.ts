import type { ResultType } from '@moelian/db';
import { staticDb } from '@moelian/db';

export const buildGenreSummaryPlan = (workId: number) =>
  staticDb.sql.public.ReaderClassificationSubmission.as('s')
    .innerJoin(staticDb.sql.public.ReaderClassificationSubmissionTag.as('st'), (f, fns) =>
      fns.eq(f.st.submission_id, f.s.id),
    )
    .innerJoin(staticDb.sql.public.Tag.as('t'), (f, fns) => fns.eq(f.t.id, f.st.tag_id))
    .select((f, fns) => ({
      tag_id: f.t.id,
      name: f.t.name,
      deleted_at: f.t.deleted_at,
      scene: f.s.scene,
      count: fns.count(),
    }))
    .where((f, fns) => fns.eq(f.s.work_id, workId))
    .groupBy((f) => f.t.id)
    .groupBy((f) => f.t.name)
    .groupBy((f) => f.t.deleted_at)
    .groupBy((f) => f.s.scene)
    .build();

export type GenreSummarySqlRow = ResultType<ReturnType<typeof buildGenreSummaryPlan>>;
