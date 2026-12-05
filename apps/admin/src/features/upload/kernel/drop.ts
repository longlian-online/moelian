import type { ContentType } from '@moelian/contracts/common';

import type { ImportSource } from '../types';
import { DOCX_EXT_REGEX, isMangaImage } from './import';

const PATH_SEPARATOR_REGEX = /[\\/]/;

interface DroppedTransferItem {
  readonly webkitGetAsEntry?: () => FileSystemEntry | null;
  readonly getAsFile: () => File | null;
}

export interface DroppedTransfer {
  readonly files: ArrayLike<File>;
  readonly items?: Iterable<DroppedTransferItem> | null;
}

const isFileEntry = (entry: FileSystemEntry): entry is FileSystemFileEntry =>
  entry.isFile && typeof Reflect.get(entry, 'file') === 'function';

const isDirectoryEntry = (entry: FileSystemEntry): entry is FileSystemDirectoryEntry =>
  entry.isDirectory && typeof Reflect.get(entry, 'createReader') === 'function';

const readDirectoryBatches = async (
  reader: FileSystemDirectoryReader,
): Promise<Array<FileSystemEntry>> => {
  // Chromium 按批次返回目录项，单次 readEntries 可能漏掉后续条目。
  const entries = await new Promise<Array<FileSystemEntry>>((resolve, reject) => {
    reader.readEntries(resolve, reject);
  });
  if (entries.length === 0) {
    return [];
  }
  const rest = await readDirectoryBatches(reader);
  return [...entries, ...rest];
};

const readEntry = async (entry: FileSystemEntry, parent = ''): Promise<Array<ImportSource>> => {
  const name = `${parent}${entry.name}`;
  if (isFileEntry(entry)) {
    const file = await new Promise<File>((resolve, reject) => {
      entry.file(resolve, reject);
    });
    return [{ name, file }];
  }
  if (!isDirectoryEntry(entry)) {
    return [];
  }
  const reader = entry.createReader();
  const entries = await readDirectoryBatches(reader);
  const children = await Promise.all(entries.map((child) => readEntry(child, `${name}/`)));
  return children.flat();
};

export const readDroppedFiles = async (transfer: DroppedTransfer): Promise<Array<ImportSource>> => {
  const items = transfer.items === null || transfer.items === undefined ? [] : [...transfer.items];
  if (items.length === 0) {
    return Array.from(transfer.files, (file) => ({
      name: file.webkitRelativePath || file.name,
      file,
    }));
  }
  // 须在 drop 事件同步期捕获 Entry，避免浏览器异步清空 DataTransferStore。
  const entries = items.map((item) => ({
    entry: item.webkitGetAsEntry?.() ?? null,
    file: item.getAsFile(),
  }));
  const chunks = await Promise.all(
    entries.map(async ({ entry, file }): Promise<Array<ImportSource>> => {
      if (entry !== null) {
        return readEntry(entry);
      }
      if (file !== null) {
        return [{ name: file.name, file }];
      }
      return [];
    }),
  );
  return chunks.flat();
};

export const uploadFileName = (path: string): string => {
  const tail = path.split(PATH_SEPARATOR_REGEX).pop();
  return tail !== undefined && tail.length > 0 ? tail : path;
};

export const acceptsUploadFile = (name: string, type: ContentType): boolean =>
  type === 'Manga' ? isMangaImage(name) : DOCX_EXT_REGEX.test(name);
