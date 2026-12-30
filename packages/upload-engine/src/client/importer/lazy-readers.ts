import { Uint8ArrayWriter } from '@zip.js/zip.js';
import type { FileEntry } from '@zip.js/zip.js';

import { UploadEngineLocalError } from '../shared/errors.ts';
import { isZipFileEntry, openZipEntries } from '../shared/zip-container.ts';
import type { LazyChapterContentReader, LazyFileReader } from '../types.ts';

const TEXT_ENCODER = new TextEncoder();

export interface ZipEntrySelection {
  rawPath: string;
  name: string;
  relativePath: string;
  size: number;
}

export const createFilesChapterReader = (
  files: Array<{
    file: File;
    relativePath: string;
    name: string;
  }>,
): LazyChapterContentReader => ({
  open: async () => ({
    entries: files.map((item) => ({
      name: item.name,
      relativePath: item.relativePath,
      size: item.file.size,
      readBytes: async () => new Uint8Array(await item.file.arrayBuffer()),
    })),
    close: async () => undefined,
  }),
});

export const createZipEntriesChapterReader = (
  archiveBlob: Blob,
  selections: Array<ZipEntrySelection>,
): LazyChapterContentReader => ({
  open: async () => {
    const archive = await openZipEntries(archiveBlob);
    try {
      const entryMap = new Map<string, FileEntry>();
      for (const entry of archive.entries) {
        if (isZipFileEntry(entry)) {
          entryMap.set(entry.filename, entry);
        }
      }

      const lazyEntries: Array<LazyFileReader> = [];
      for (const selection of selections) {
        const zipEntry = entryMap.get(selection.rawPath);
        if (!zipEntry) {
          throw new UploadEngineLocalError(`压缩包内缺少预期文件：${selection.name}`);
        }
        lazyEntries.push({
          name: selection.name,
          relativePath: selection.relativePath,
          size: selection.size,
          readBytes: (signal) =>
            zipEntry.getData(new Uint8ArrayWriter(), signal !== undefined ? { signal } : undefined),
        });
      }

      return {
        entries: lazyEntries,
        close: archive.close,
      };
    } catch (error: unknown) {
      await archive.close().catch(() => {
        // pass
      });
      throw error;
    }
  },
});

export const createInMemoryTxtChapterReader = (
  title: string,
  text: string,
): LazyChapterContentReader => {
  const bytes = TEXT_ENCODER.encode(text);
  const fileName = `${title}.txt`;
  return {
    open: async () => ({
      entries: [
        {
          name: fileName,
          relativePath: fileName,
          size: bytes.byteLength,
          readBytes: async () => bytes,
        },
      ],
      close: async () => undefined,
    }),
  };
};
