import type { QueryClient } from '@tanstack/react-query';

import { orpc } from '@/lib/orpc';

export const invalidateWorkChapterCaches = (client: QueryClient, workId: number): void => {
  void client.invalidateQueries({
    queryKey: orpc.admin.chapters.list.key({ input: { params: { workId } } }),
  });
  void client.invalidateQueries({
    queryKey: orpc.admin.works.get.key({ input: { params: { id: workId } } }),
  });
  void client.invalidateQueries({
    queryKey: orpc.admin.works.list.key(),
  });
  void client.invalidateQueries({
    queryKey: orpc.admin.analytics.pulse.key(),
  });
};
