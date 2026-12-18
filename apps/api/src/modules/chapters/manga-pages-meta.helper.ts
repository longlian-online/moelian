import type { AdminChapterMangaPageItem } from '@moelian/contracts/admin';
import {
  extractFileExtension,
  isAllowedMangaExt,
  MangaPageDimensionsMapSchema,
} from '@moelian/contracts/common';
import type { ChapterUploadFile, MangaPageDimensionsMap } from '@moelian/contracts/common';
import { formatMangaPageName } from '@moelian/upload-engine/core';

export const parseMangaPagesMeta = (raw: unknown): MangaPageDimensionsMap => {
  if (raw === null || raw === undefined) {
    return {};
  }
  const parsed = MangaPageDimensionsMapSchema.safeParse(raw);
  return parsed.success ? parsed.data : {};
};

export const buildMangaPagesMetaFromUploads = (
  files: Array<ChapterUploadFile>,
): MangaPageDimensionsMap | undefined => {
  const result: MangaPageDimensionsMap = {};
  let hasAny = false;
  for (const file of files) {
    if (file.width !== undefined && file.height !== undefined) {
      result[file.storageName] = { width: file.width, height: file.height };
      hasAny = true;
    }
  }
  return hasAny ? result : undefined;
};

export const buildMangaPagesMetaFromEditPlan = (
  pages: Array<AdminChapterMangaPageItem>,
  existingMeta: MangaPageDimensionsMap,
): MangaPageDimensionsMap | undefined => {
  const result: MangaPageDimensionsMap = {};
  let hasAny = false;

  for (let index = 0; index < pages.length; index += 1) {
    const page = pages[index];
    if (!page) continue;

    if (page.source === 'existing') {
      const dims = existingMeta[page.storageName];
      if (!dims) continue;
      const ext = extractFileExtension(page.storageName);
      if (!isAllowedMangaExt(ext)) continue;
      result[formatMangaPageName(index, ext)] = dims;
      hasAny = true;
    } else if (page.width !== undefined && page.height !== undefined) {
      result[page.storageName] = { width: page.width, height: page.height };
      hasAny = true;
    }
  }

  return hasAny ? result : undefined;
};
