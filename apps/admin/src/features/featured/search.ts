import { orpc } from '@/lib/orpc/client';
import { AccountStatus, PublishStatus } from '@moelian/contracts/common';

export const buildFeaturedStateQueryOptions = () => orpc.admin.featured.get.queryOptions();

export const buildFeaturedCuratorsQueryOptions = () =>
  orpc.admin.admins.list.queryOptions({
    input: {
      query: {
        page: 1,
        limit: 100,
        status: AccountStatus.Active,
      },
    },
  });

export const buildFeaturedWorkPickerQueryOptions = (keyword: string) =>
  orpc.admin.works.list.queryOptions({
    input: {
      query: {
        page: 1,
        limit: 20,
        status: PublishStatus.Published,
        ...(keyword.trim().length > 0 ? { q: keyword.trim() } : {}),
      },
    },
  });
