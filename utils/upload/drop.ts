import type { ImportSource } from '~/shared/types/upload-worker';

import { isMangaImage } from './import';

async function readEntry(entry: FileSystemEntry, parent = ''): Promise<ImportSource[]> {
  const name = `${parent}${entry.name}`;
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) =>
      (entry as FileSystemFileEntry).file(resolve, reject),
    );
    return [{ name, file }];
  }
  if (!entry.isDirectory) return [];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const result: ImportSource[] = [];
  // Chromium returns directory entries in batches; one read may omit later pages.
  while (true) {
    const entries = await new Promise<FileSystemEntry[]>((resolve, reject) =>
      reader.readEntries(resolve, reject),
    );
    if (!entries.length) break;
    for (const child of entries) result.push(...(await readEntry(child, `${name}/`)));
  }
  return result;
}
export async function readDroppedFiles(transfer: DataTransfer): Promise<ImportSource[]> {
  const items = Array.from(transfer.items ?? []);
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
  const result: ImportSource[] = [];
  for (const { entry, file } of entries) {
    if (entry) result.push(...(await readEntry(entry)));
    else if (file) result.push({ name: file.name, file });
  }
  return result;
}

export function uploadFileName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

export function acceptsUploadFile(name: string, type: 'Manga' | 'Novel'): boolean {
  return type === 'Manga' ? isMangaImage(name) : /\.docx$/i.test(name);
}
