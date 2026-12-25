import { stripImageStyleSuffix } from '@moelian/contracts/common';
import type { PublicChapterMangaPage } from '@moelian/contracts/public';

const URL_QUERY_OR_HASH_SPLIT_PATTERN = /[?#]/;

export const getBaseFilenameFromCosUrl = (url: string): string => {
  if (!url) return '';
  const urlWithoutQuery = url.split(URL_QUERY_OR_HASH_SPLIT_PATTERN)[0] ?? '';
  const pathParts = urlWithoutQuery.split('/');
  const filenameWithExt = stripImageStyleSuffix(pathParts.at(-1) ?? '');
  const lastDotIndex = filenameWithExt.lastIndexOf('.');
  return lastDotIndex > 0 ? filenameWithExt.substring(0, lastDotIndex) : filenameWithExt;
};

export const parseFilenameIndexes = (
  filenameBase: string,
): {
  mainIndex: number;
  subIndex: number;
} => {
  let mainIndex: number;
  let subIndex: number;

  if (filenameBase.includes('-')) {
    const [mainPart = '', subPart = ''] = filenameBase.split('-');
    mainIndex = parseInt(mainPart, 10);
    subIndex = parseInt(subPart, 10);
  } else {
    mainIndex = parseInt(filenameBase, 10);
    subIndex = 0;
  }

  return {
    mainIndex: isNaN(mainIndex) ? 0 : mainIndex,
    subIndex: isNaN(subIndex) ? 0 : subIndex,
  };
};

const compareCosUrlsByFilenameNaturalOrder = (urlA: string, urlB: string): number => {
  const indexA = parseFilenameIndexes(getBaseFilenameFromCosUrl(urlA));
  const indexB = parseFilenameIndexes(getBaseFilenameFromCosUrl(urlB));
  if (indexA.mainIndex !== indexB.mainIndex) {
    return indexA.mainIndex - indexB.mainIndex;
  }
  return indexA.subIndex - indexB.subIndex;
};

/** 按页码与子页码（如 0-0、1）原地排序 COS URL 数组。 */
export const sortUrlArrayByFilenameNaturalOrder = (
  urlsArray: Array<string> | null | undefined,
): Array<string> => {
  if (!urlsArray || urlsArray.length === 0) {
    return [];
  }

  urlsArray.sort(compareCosUrlsByFilenameNaturalOrder);

  return urlsArray;
};

export const sortMangaPagesByFilenameNaturalOrder = (
  pages: Array<PublicChapterMangaPage> | null | undefined,
): Array<PublicChapterMangaPage> => {
  if (!pages || pages.length === 0) {
    return [];
  }
  return pages.toSorted((left, right) => compareCosUrlsByFilenameNaturalOrder(left.url, right.url));
};

export const resolveSortedMangaPages = (
  pages: Array<PublicChapterMangaPage> | null | undefined,
  urls: Array<string> | null | undefined,
): Array<PublicChapterMangaPage> => {
  if (pages && pages.length > 0) {
    return sortMangaPagesByFilenameNaturalOrder(pages);
  }
  if (!urls || urls.length === 0) {
    return [];
  }
  return sortUrlArrayByFilenameNaturalOrder([...urls]).map((url) => ({ url }));
};
