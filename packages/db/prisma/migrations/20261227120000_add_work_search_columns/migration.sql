SET LOCAL lock_timeout = '10s';

ALTER TABLE "Work"
  ADD COLUMN "search_title_compact" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "search_author_compact" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "search_group_compact" TEXT NOT NULL DEFAULT '';
