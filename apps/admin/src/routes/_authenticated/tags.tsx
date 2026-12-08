import { createFileRoute } from '@tanstack/react-router';

import { tagsSearchSchema } from '@/features/tags/search';
import { TagsPage } from '@/features/tags/TagsPage';

export const Route = createFileRoute('/_authenticated/tags')({
  validateSearch: tagsSearchSchema,
  component: TagsPage,
});
