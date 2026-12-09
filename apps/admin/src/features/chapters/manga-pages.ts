import { useEffect, useState } from 'react';

import type {
  AdminChapterMangaPageItem,
  AdminChapterPreviewMangaPage,
} from '@moelian/contracts/admin';
import { UPLOAD_LIMITS } from '@moelian/contracts/common';
import type { MangaAllowedExt } from '@moelian/contracts/common';
import type { ProcessedMangaImage } from '@moelian/upload-engine/client';
import { formatMangaPageName } from '@moelian/upload-engine/core';

const PAGE_NUMBER_PAD_LENGTH = 3;
const DEFAULT_CONTAINER_WIDTH = 960;
const MIN_COLUMN_COUNT = 2;
const MAX_COLUMN_COUNT = 6;
const COLUMN_PITCH_PX = 182;
const COLUMN_GAP_PX = 12;

export const MIN_KEPT_PAGE_MESSAGE = '章节至少须保留 1 页有效图片';

export const formatOutputPageNumber = (pageNumber: number): string =>
  `#${String(pageNumber).padStart(PAGE_NUMBER_PAD_LENGTH, '0')}`;

export interface ExistingMangaEditablePage {
  readonly kind: 'existing';
  readonly pageId: string;
  readonly storageName: string;
  readonly previewUrl: string;
  readonly displayName: string;
  readonly size: number;
  readonly kept: boolean;
}

export interface LocalMangaEditablePage {
  readonly kind: 'added' | 'replaced';
  readonly pageId: string;
  readonly previewUrl: string;
  readonly displayName: string;
  readonly size: number;
  readonly width: number;
  readonly height: number;
  readonly blob: Blob;
  readonly ext: MangaAllowedExt;
  readonly mimeType: string;
  readonly kept: boolean;
}

export type MangaEditablePage = ExistingMangaEditablePage | LocalMangaEditablePage;

interface PlannedMangaPageUpload {
  readonly storageName: string;
  readonly size: number;
  readonly blob: Blob;
  readonly contentType: string;
}

export interface MangaPagesSavePlan {
  readonly keptCount: number;
  readonly totalBytes: number;
  readonly uploadFiles: ReadonlyArray<PlannedMangaPageUpload>;
  readonly requestPages: ReadonlyArray<AdminChapterMangaPageItem>;
}

export const buildInitialMangaPages = (
  pages: ReadonlyArray<AdminChapterPreviewMangaPage>,
  keyPrefix = 'page',
): ReadonlyArray<ExistingMangaEditablePage> =>
  pages.map((page, index) => ({
    kind: 'existing',
    pageId: `${keyPrefix}:existing:${index}:${page.storageName}`,
    storageName: page.storageName,
    previewUrl: page.url,
    displayName: page.storageName,
    size: page.size,
    kept: true,
  }));

export const createLocalMangaPages = (
  processed: ReadonlyArray<ProcessedMangaImage>,
  kind: 'added' | 'replaced',
  createPageId: () => string,
  createPreviewUrl: (blob: Blob) => string,
): ReadonlyArray<LocalMangaEditablePage> =>
  processed.map((image, index) => ({
    kind: index === 0 ? kind : 'added',
    pageId: createPageId(),
    previewUrl: createPreviewUrl(image.blob),
    displayName: image.originalName,
    size: image.size,
    width: image.width,
    height: image.height,
    blob: image.blob,
    ext: image.ext,
    mimeType: image.mimeType,
    kept: true,
  }));

export const computeKeptOutputNumbers = (
  pages: ReadonlyArray<MangaEditablePage>,
): ReadonlyArray<number | null> => {
  let keptCounter = 0;
  return pages.map((page) => {
    if (!page.kept) {
      return null;
    }
    keptCounter += 1;
    return keptCounter;
  });
};

export const areMangaPagesEqual = (
  current: ReadonlyArray<MangaEditablePage>,
  initial: ReadonlyArray<ExistingMangaEditablePage>,
): boolean => {
  if (current.length !== initial.length) {
    return false;
  }
  for (let index = 0; index < current.length; index += 1) {
    const left = current[index];
    const right = initial[index];
    if (
      left === undefined ||
      right === undefined ||
      left.kind !== 'existing' ||
      left.pageId !== right.pageId ||
      left.storageName !== right.storageName ||
      left.kept !== right.kept
    ) {
      return false;
    }
  }
  return true;
};

export const buildMangaPagesSavePlan = (
  pages: ReadonlyArray<MangaEditablePage>,
):
  | { readonly ok: true; readonly plan: MangaPagesSavePlan }
  | { readonly ok: false; readonly message: string } => {
  const keptPages = pages.filter((page) => page.kept);
  if (keptPages.length === 0) {
    return { ok: false, message: MIN_KEPT_PAGE_MESSAGE };
  }
  if (keptPages.length > UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER) {
    return {
      ok: false,
      message: `单章画页数不能超过 ${UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER} 页`,
    };
  }

  const uploadFiles: Array<PlannedMangaPageUpload> = [];
  const requestPages: Array<AdminChapterMangaPageItem> = [];
  let totalBytes = 0;

  for (let index = 0; index < keptPages.length; index += 1) {
    const page = keptPages[index];
    if (page === undefined) continue;
    totalBytes += page.size;

    if (page.kind === 'existing') {
      requestPages.push({
        source: 'existing',
        storageName: page.storageName,
      });
    } else {
      const targetName = formatMangaPageName(index, page.ext);
      uploadFiles.push({
        storageName: targetName,
        size: page.size,
        blob: page.blob,
        contentType: page.mimeType,
      });
      requestPages.push({
        source: 'uploaded',
        storageName: targetName,
        size: page.size,
      });
    }
  }

  if (totalBytes > UPLOAD_LIMITS.MAX_BATCH_BYTES) {
    return { ok: false, message: '单章画页总大小超出允许上限' };
  }

  return {
    ok: true,
    plan: {
      keptCount: keptPages.length,
      totalBytes,
      uploadFiles,
      requestPages,
    },
  };
};

const resolveMangaGridColumns = (width: number): number =>
  Math.max(
    MIN_COLUMN_COUNT,
    Math.min(MAX_COLUMN_COUNT, Math.floor((width + COLUMN_GAP_PX) / COLUMN_PITCH_PX)),
  );

export const useMangaGridColumns = (element: HTMLElement | null): number => {
  const [columns, setColumns] = useState(() => resolveMangaGridColumns(DEFAULT_CONTAINER_WIDTH));

  useEffect(() => {
    if (element === null || typeof ResizeObserver !== 'function') {
      return undefined;
    }
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width !== undefined && width > 0) {
        setColumns(resolveMangaGridColumns(Math.floor(width)));
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [element]);

  return columns;
};
