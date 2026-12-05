import { describe, expect, it } from 'vitest';

import { acceptsUploadFile, readDroppedFiles, uploadFileName } from '@/features/upload/kernel/drop';
import type { DroppedTransfer } from '@/features/upload/kernel/drop';

const createMockFileEntry = (name: string, file: File): FileSystemFileEntry => ({
  isFile: true,
  isDirectory: false,
  name,
  fullPath: `/${name}`,
  filesystem: {} as FileSystem,
  getParent: () => undefined,
  file: (onSuccess: (value: File) => void) => {
    onSuccess(file);
  },
});

const createMockDirectoryEntry = (
  name: string,
  batches: ReadonlyArray<ReadonlyArray<FileSystemEntry>>,
): FileSystemDirectoryEntry => ({
  isFile: false,
  isDirectory: true,
  name,
  fullPath: `/${name}`,
  filesystem: {} as FileSystem,
  getParent: () => undefined,
  getDirectory: () => undefined,
  getFile: () => undefined,
  createReader: () => {
    let cursor = 0;
    return {
      readEntries: (onSuccess: (entries: Array<FileSystemEntry>) => void) => {
        const next = batches[cursor] ?? [];
        cursor += 1;
        onSuccess([...next]);
      },
    };
  },
});

describe('upload/kernel/drop', () => {
  it('拖入文件时即使浏览器只提供 files 也能读取', async () => {
    const file = new File(['x'], '1.png');
    const transfer: DroppedTransfer = { files: [file] };
    expect(await readDroppedFiles(transfer)).toEqual([{ name: '1.png', file }]);
  });

  it('只展示原文件名，漫画拒绝压缩包，小说接受DOCX', () => {
    expect(uploadFileName('1.zip/1/4.jpg')).toBe('4.jpg');
    expect(uploadFileName('第一卷/第一章.docx')).toBe('第一章.docx');
    expect(acceptsUploadFile('1.zip', 'Manga')).toBe(false);
    expect(acceptsUploadFile('folder/1.jpg', 'Manga')).toBe(true);
    expect(acceptsUploadFile('folder/第一章.docx', 'Novel')).toBe(true);
    expect(acceptsUploadFile('folder/1.zip', 'Novel')).toBe(false);
  });

  it('递归拉取 Chromium 分批 readEntries 的多级目录文件', async () => {
    const first = new File(['a'], '1.png');
    const second = new File(['b'], '2.png');
    const nested = new File(['c'], '3.png');

    const nestedDir = createMockDirectoryEntry('sub', [[createMockFileEntry('3.png', nested)], []]);
    const rootDir = createMockDirectoryEntry('vol1', [
      [createMockFileEntry('1.png', first)],
      [createMockFileEntry('2.png', second), nestedDir],
      [],
    ]);

    const transfer: DroppedTransfer = {
      files: [],
      items: [
        {
          webkitGetAsEntry: () => rootDir,
          getAsFile: () => null,
        },
      ],
    };

    expect(await readDroppedFiles(transfer)).toEqual([
      { name: 'vol1/1.png', file: first },
      { name: 'vol1/2.png', file: second },
      { name: 'vol1/sub/3.png', file: nested },
    ]);
  });
});
