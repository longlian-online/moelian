import type { ContentType, PublicWorkSort, TagMatchMode } from '@moelian/contracts/common';
import type { PublicWorkListOutput } from '@moelian/contracts/public';

export interface FetchWorkPageQuery {
  readonly page?: number;
  readonly limit?: number;
  readonly contentType?: ContentType;
  readonly key?: string;
  readonly tags?: ReadonlyArray<string>;
  readonly tagMatchMode?: TagMatchMode;
  readonly sortType?: PublicWorkSort;
}

export const fetchWorkPage = async (
  query: FetchWorkPageQuery,
  signal?: AbortSignal,
): Promise<PublicWorkListOutput> => {
  const trimmedKey = query.key?.trim();
  const filteredTags = query.tags?.map((tag) => tag.trim()).filter((tag) => tag.length > 0);
  return usePublicApi().works.list(
    {
      query: {
        page: query.page,
        limit: query.limit,
        contentType: query.contentType,
        key: trimmedKey && trimmedKey.length > 0 ? trimmedKey : undefined,
        tags: filteredTags && filteredTags.length > 0 ? filteredTags : undefined,
        tagMatchMode: query.tagMatchMode,
        sortType: query.sortType,
      },
    },
    signal ? { signal } : undefined,
  );
};
