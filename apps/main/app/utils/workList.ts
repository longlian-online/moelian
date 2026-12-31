import type {
  ContentType,
  LengthType,
  PublicWorkSort,
  SerialStatus,
  TagMatchMode,
} from '@moelian/contracts/common';
import type { PublicWorkListOutput } from '@moelian/contracts/public';
import type { PublicApiClient } from '~/composables/usePublicApi';

export const PUBLIC_WORK_PAGE_LIMIT = 24;

export interface FetchWorkPageQuery {
  page?: number;
  limit?: number;
  contentType?: ContentType;
  lengthType?: LengthType;
  serialStatus?: SerialStatus;
  key?: string;
  tags?: Array<string>;
  tagMatchMode?: TagMatchMode;
  sortType?: PublicWorkSort;
}

export const fetchWorkPage = async (
  client: PublicApiClient,
  query: FetchWorkPageQuery,
  signal?: AbortSignal,
): Promise<PublicWorkListOutput> => {
  const trimmedKey = query.key?.trim();
  const filteredTags = query.tags?.map((tag) => tag.trim()).filter((tag) => tag.length > 0);
  return client.works.list(
    {
      query: {
        page: query.page,
        limit: query.limit,
        contentType: query.contentType,
        lengthType: query.lengthType,
        serialStatus: query.serialStatus,
        key: trimmedKey && trimmedKey.length > 0 ? trimmedKey : undefined,
        tags: filteredTags && filteredTags.length > 0 ? filteredTags : undefined,
        tagMatchMode: query.tagMatchMode,
        sortType: query.sortType,
      },
    },
    signal ? { signal } : undefined,
  );
};
