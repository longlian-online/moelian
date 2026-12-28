import { expect, it } from 'vitest';

import { submissionImageError, submissionManifestError } from '@moelian/contracts/common';

import {
  createReaderUploadEngine,
  defaultUploadIds,
  uploadSelection,
} from '../../src/client/reader.ts';
import {
  createDualFormatConflictFixture,
  createIllustratedDocxFixture,
  createLongTxtFixture,
  createUtf16NovelBundleFixture,
} from '../fixtures/synthetic-builders.ts';

it('读者共用小说预检，支持分章、DOCX、压缩包及同名择一', async () => {
  const engine = createReaderUploadEngine({
    transport: {
      submit: true,
      initChapterUpload: async () => {
        throw Error('仅预检');
      },
      presignChapterUpload: async () => {
        throw Error('仅预检');
      },
      commitChapterUpload: async () => {
        throw Error('仅预检');
      },
    },
  });
  const inspect = (files: Array<File>) =>
    engine.inspect(files, { mode: 'work', contentType: 'Novel', workId: 1 });
  try {
    expect(
      (await inspect([createLongTxtFixture()])).txtSplitPreview?.chapters.length,
    ).toBeGreaterThan(1);
    expect((await inspect([createIllustratedDocxFixture()])).items).toHaveLength(1);
    const bundle = await inspect([createUtf16NovelBundleFixture()]);
    const ids = defaultUploadIds(bundle);
    expect(ids.length).toBeGreaterThan(1);
    expect(
      uploadSelection(bundle, new Set(ids.toReversed()), {}).selection.selectedItemIds,
    ).toEqual(ids);
    const scan = await inspect(createDualFormatConflictFixture());
    const conflict = scan.conflicts[0];
    if (!conflict) throw Error('缺少同名冲突');
    const selected = new Set([conflict.itemId]);
    expect(uploadSelection(scan, selected, {}).ready).toBe(false);
    expect(uploadSelection(scan, selected, { [conflict.conflictId]: 'txt' }).ready).toBe(true);
    expect(uploadSelection(scan, new Set(), {}).conflicts).toHaveLength(0);
    const replace = {
      mode: 'work',
      workId: 1,
      contentType: 'Novel',
      replaceChapterId: 5,
      replaceChapterTitle: '原章节',
    } as const;
    const replacement = await engine.inspect([createLongTxtFixture()], replace);
    expect(replacement.txtSplitPreview).toBeNull();
    expect(replacement.items.map((i) => i.title)).toEqual(['原章节']);
    await expect(
      engine.inspect([createLongTxtFixture(), createIllustratedDocxFixture()], replace),
    ).rejects.toThrow(Error);
    await expect(inspect([new File(['不能导入'], 'book.epub')])).rejects.toThrow(Error);
  } finally {
    await engine.dispose();
  }
});

it('投稿插图在传输前按格式、单边及总像素校验', () => {
  expect(submissionImageError('bmp', 10, 10)).toContain('格式');
  expect(submissionImageError('jpg', 6000, 5000)).toContain('像素');
  expect(submissionImageError('png', 16384, 1)).toContain('单边');
  expect(submissionImageError('jpg', 6000, 4000)).toBeNull();
  expect(submissionImageError('webp')).toContain('尺寸');
});

it('漫画的第 101 页不可上传，小说索引不占图片名额', () => {
  const images = Array.from({ length: 100 }, (_, i) => ({
    storageName: String(i + 1).padStart(6, '0') + '.jpg',
    size: 1,
  }));
  expect(
    submissionManifestError([...images, { storageName: '000101.jpg', size: 1 }], 101),
  ).toContain('100');
  expect(
    submissionManifestError([...images, { storageName: 'index.json', size: 1 }], 101),
  ).toBeNull();
});
