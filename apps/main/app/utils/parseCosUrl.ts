export const getBaseFilenameFromCosUrl = (url: string): string => {
  if (!url) return '';
  const urlWithoutQuery = url.split('?')[0] ?? '';
  const pathParts = urlWithoutQuery.split('/');
  const filenameWithExt = pathParts.at(-1) ?? '';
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

/** 按页码与子页码（如 0-0、1）原地排序 COS URL 数组。 */
export const sortUrlArrayByFilenameNaturalOrder = (
  urlsArray: Array<string> | null | undefined,
): Array<string> => {
  if (!urlsArray || urlsArray.length === 0) {
    return [];
  }

  urlsArray.sort((urlA, urlB) => {
    const baseNameA = getBaseFilenameFromCosUrl(urlA);
    const indexA = parseFilenameIndexes(baseNameA);

    const baseNameB = getBaseFilenameFromCosUrl(urlB);
    const indexB = parseFilenameIndexes(baseNameB);

    if (indexA.mainIndex !== indexB.mainIndex) {
      return indexA.mainIndex - indexB.mainIndex;
    }

    return indexA.subIndex - indexB.subIndex;
  });

  return urlsArray;
};
