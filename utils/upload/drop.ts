import type { ImportSource } from '~/shared/types/upload-worker';

import { isMangaImage } from './import';

const PATH_SEPARATOR_REGEX = /[\\/]/;
const DOCX_EXT_REGEX = /\.docx$/i;

interface DroppedTransferItem {
  webkitGetAsEntry?: () => FileSystemEntry | null;
  getAsFile: () => File | null;
}

interface DroppedTransfer {
  files: ArrayLike<File>;
  items?: Iterable<DroppedTransferItem> | null;
}

const readDirectoryBatches = async (
  reader: FileSystemDirectoryReader,
): Promise<Array<FileSystemEntry>> => {
  // Chromium returns directory entries in batches; one read may omit later pages.
  const entries = await new Promise<Array<FileSystemEntry>>((resolve, reject) =>
    reader.readEntries(resolve, reject),
  );
  if (!entries.length) return [];
  const rest = await readDirectoryBatches(reader);
  return [...entries, ...rest];
};

const readEntry = async (entry: FileSystemEntry, parent = ''): Promise<Array<ImportSource>> => {
  const name = `${parent}${entry.name}`;
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) =>
      (entry as FileSystemFileEntry).file(resolve, reject),
    );
    return [{ name, file }];
  }
  if (!entry.isDirectory) return [];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const entries = await readDirectoryBatches(reader);
  const children = await Promise.all(entries.map((child) => readEntry(child, `${name}/`)));
  return children.flat();
};

export const readDroppedFiles = async (transfer: DroppedTransfer): Promise<Array<ImportSource>> => {
  const items = [...(transfer.items ?? [])];
  if (!items.length)
    return Array.from(transfer.files, (file) => ({
      name: file.webkitRelativePath || file.name,
      file,
    }));
  // Capture entries while the drop event still owns the DataTransfer store.
  const entries = items.map((item) => ({
    entry: item.webkitGetAsEntry?.(),
    file: item.getAsFile(),
  }));
  const chunks = await Promise.all(
    entries.map(async ({ entry, file }): Promise<Array<ImportSource>> => {
      if (entry) return readEntry(entry);
      if (file) return [{ name: file.name, file }];
      return [];
    }),
  );
  return chunks.flat();
};

export const uploadFileName = (path: string): string => {
  const tail = path.split(PATH_SEPARATOR_REGEX).pop();
  return tail && tail.length > 0 ? tail : path;
};

export const acceptsUploadFile = (name: string, type: 'Manga' | 'Novel'): boolean =>
  type === 'Manga' ? isMangaImage(name) : DOCX_EXT_REGEX.test(name);
