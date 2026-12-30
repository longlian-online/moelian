import { describe, expect, it } from 'vitest';

import { ContentType } from '@moelian/contracts/common';

import { inspectUploadInput } from '../../src/client/importer/chapter-importer.ts';
import { splitTxtWithRegex } from '../../src/client/importer/txt-split.ts';
import { INSPECTION_ERROR_CODES } from '../../src/client/importer/types.ts';
import {
  buildRawZip,
  createDualFormatConflictFixture,
  createEncryptedZipFixture,
  createFake7zAsZipFixture,
  createFakeRarAsZipFixture,
  createFileFromBytes,
  createFlatMultiChapterMangaZipFixture,
  createHighRatioZipBombFixture,
  createLongTxtFixture,
  createNestedZipFixture,
  createSyntheticPng,
  createUtf16NovelBundleFixture,
  createZipBombFixture,
} from '../fixtures/synthetic-builders.ts';

const GIF_1X1_BYTES = new Uint8Array([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00, 0x00, 0x00, 0x00,
  0xff, 0xff, 0xff, 0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00, 0x00, 0x00,
  0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00, 0x3b,
]);

describe('Flat chapter importer (manga flat rules & novel TXT/DOCX)', () => {
  it('inspects single-level multi-chapter manga ZIP with natural sort, GB18030 filename, and OS junk filtering', async () => {
    const bundleFile = createFlatMultiChapterMangaZipFixture();

    const { result, session } = await inspectUploadInput('insp-bundle', [bundleFile], {
      mode: 'work',
      workId: 1,
      contentType: ContentType.Manga,
    });

    expect(result.canCommit).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.paradigm).toBe('MANGA_MULTI');
    expect(result.sourceBundleName).toBe('漫画多话包.zip');
    expect(result.items.map((item) => item.title)).toEqual(['第1话', '第2话', '第10话']);
    expect(result.ignoredSystemFilesCount).toBe(4);

    const ch1 = result.items[0];
    expect(ch1?.fileCount).toBe(4);
    const ch1Entry = ch1 ? session.items.get(ch1.itemId) : undefined;
    expect(ch1Entry).toBeDefined();
    if (!ch1Entry) {
      return;
    }
    const contentSession = await ch1Entry.reader.open();
    try {
      const names = contentSession.entries.map((entry) => entry.name);
      expect(names).toEqual(['001.png', '002.png', '999-Amor_.png', '999P-胡桃.jpg']);
    } finally {
      await contentSession.close();
    }
  });

  it('supports multiple flat single-chapter ZIPs (including optional macOS wrapper dir) and rejects spoofed GIF in manga mode', async () => {
    const png = createSyntheticPng(16, 16);
    const zip1 = createFileFromBytes(
      buildRawZip([
        { name: '第1话/001.png', data: png, compression: 'deflate' },
        { name: '第1话/002.png', data: png, compression: 'deflate' },
      ]),
      '第1话.zip',
      { type: 'application/zip' },
    );
    const zip10 = createFileFromBytes(
      buildRawZip([{ name: '001.png', data: png, compression: 'deflate' }]),
      '第10话.zip',
      { type: 'application/zip' },
    );
    const zip2 = createFileFromBytes(
      buildRawZip([{ name: '001.png', data: png, compression: 'deflate' }]),
      '第2话.zip',
      { type: 'application/zip' },
    );

    const multiZipOutcome = await inspectUploadInput('insp-multi-zip', [zip10, zip1, zip2], {
      mode: 'work',
      workId: 1,
      contentType: ContentType.Manga,
    });
    expect(multiZipOutcome.result.canCommit).toBe(true);
    expect(multiZipOutcome.result.paradigm).toBe('MANGA_MULTI');
    expect(multiZipOutcome.result.items.map((item) => item.title)).toEqual([
      '第1话',
      '第2话',
      '第10话',
    ]);

    const firstItem = multiZipOutcome.result.items[0];
    const firstEntry = firstItem ? multiZipOutcome.session.items.get(firstItem.itemId) : undefined;
    expect(firstEntry).toBeDefined();
    if (!firstEntry) {
      return;
    }
    const opened = await firstEntry.reader.open();
    try {
      expect(opened.entries.map((entry) => entry.name)).toEqual(['001.png', '002.png']);
      expect((await opened.entries[0]?.readBytes())?.byteLength).toBe(png.byteLength);
    } finally {
      await opened.close();
    }

    const spoofedGifAsPng = createFileFromBytes(GIF_1X1_BYTES, '001.png', { type: 'image/png' });
    const spoofedOutcome = await inspectUploadInput('insp-gif-spoof', [spoofedGifAsPng], {
      mode: 'work',
      workId: 1,
      contentType: ContentType.Manga,
    });
    expect(spoofedOutcome.result.canCommit).toBe(false);
    expect(
      spoofedOutcome.result.errors.some(
        (error) => error.code === INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
      ),
    ).toBe(true);
  });

  it('accepts DragEvent input through file-selector and ignores replaceChapterTitle when replaceChapterId is absent', async () => {
    const png = createSyntheticPng(16, 16);
    const f1 = createFileFromBytes(png, '001.png');
    const f2 = createFileFromBytes(png, '002.png');
    const dragEventLike = {
      type: 'drop',
      dataTransfer: {
        items: [f1, f2].map((file) => ({
          kind: 'file',
          getAsFile: () => file,
        })),
      },
    };

    const outcome = await inspectUploadInput('insp-drag', dragEventLike, {
      mode: 'work',
      workId: 1,
      contentType: ContentType.Manga,
      replaceChapterTitle: '不应覆盖标题',
    });
    expect(outcome.result.canCommit).toBe(true);
    expect(outcome.result.paradigm).toBe('MANGA_SINGLE');
    expect(outcome.result.items).toHaveLength(1);
    expect(outcome.result.items[0]?.title).toBe('001');
  });

  it('sorts UTF-16 LE novel bundle naturally and rejects unsupported .epub files', async () => {
    const novelBundle = createUtf16NovelBundleFixture();
    const { result } = await inspectUploadInput('insp-novel-zip', [novelBundle], {
      mode: 'work',
      workId: 10,
      contentType: ContentType.Novel,
    });

    expect(result.canCommit).toBe(true);
    expect(result.paradigm).toBe('NOVEL');
    expect(result.items.map((item) => item.title)).toEqual(['第1章', '第2章', '第10章', '第22章']);
    expect(result.items.map((item) => item.sortHint)).toEqual([0, 1, 2, 3]);

    const epubFile = createFileFromBytes(
      buildRawZip([{ name: 'mimetype', data: new TextEncoder().encode('application/epub+zip') }]),
      'book.epub',
    );
    const epubRes = await inspectUploadInput('insp-epub-rejected', [epubFile], {
      mode: 'work',
      workId: 10,
      contentType: ContentType.Novel,
    });
    expect(epubRes.result.canCommit).toBe(false);
    expect(
      epubRes.result.errors.some(
        (error) => error.code === INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
      ),
    ).toBe(true);
  });

  it('detects flat multi-chapter manga folder and single/replace manga without mutating raw directory names', async () => {
    const png = createSyntheticPng(16, 16);
    const ch1 = createFileFromBytes(png, '001.png', {
      relativePath: '作品/[原样保留]第1话/001.png',
    });
    const ch2 = createFileFromBytes(png, '001.png', {
      relativePath: '作品/[原样保留]第2话/001.png',
    });

    const multi = await inspectUploadInput('insp-multi', [ch1, ch2], {
      mode: 'work',
      workId: 1,
      contentType: ContentType.Manga,
    });
    expect(multi.result.canCommit).toBe(true);
    expect(multi.result.paradigm).toBe('MANGA_MULTI');
    expect(multi.result.items.map((item) => item.title)).toEqual([
      '[原样保留]第1话',
      '[原样保留]第2话',
    ]);

    const flat1 = createFileFromBytes(png, '01.png');
    const flat2 = createFileFromBytes(png, '02.png');
    const single = await inspectUploadInput('insp-single', [flat1, flat2], {
      mode: 'work',
      workId: 1,
      contentType: ContentType.Manga,
      replaceChapterId: 99,
      replaceChapterTitle: '替换第一话',
    });
    expect(single.result.canCommit).toBe(true);
    expect(single.result.paradigm).toBe('MANGA_SINGLE');
    expect(single.result.items).toHaveLength(1);
    expect(single.result.items[0]?.title).toBe('替换第一话');
  });

  it('detects dual-format (.txt + .docx) conflict without silent drop and supports long TXT regex split preview', async () => {
    const conflictFiles = createDualFormatConflictFixture();
    const conflictRes = await inspectUploadInput('insp-conflict', conflictFiles, {
      mode: 'work',
      workId: 2,
      contentType: ContentType.Novel,
    });

    expect(conflictRes.result.canCommit).toBe(true);
    expect(conflictRes.result.items).toHaveLength(2);
    expect(conflictRes.result.conflicts).toHaveLength(1);
    expect(conflictRes.result.conflicts[0]?.txtFileName).toBe('第一章.txt');
    expect(conflictRes.result.conflicts[0]?.docxFileName).toBe('第一章.docx');

    const longTxt = createLongTxtFixture();
    const longRes = await inspectUploadInput('insp-long-txt', [longTxt], {
      mode: 'work',
      workId: 2,
      contentType: ContentType.Novel,
    });
    expect(longRes.result.canCommit).toBe(true);
    expect(longRes.result.txtSplitPreview?.detectedEncoding).toBe('utf-16le');
    expect(longRes.result.txtSplitPreview?.isValidPattern).toBe(true);
    expect(longRes.result.txtSplitPreview?.chapters.map((chapter) => chapter.title)).toEqual([
      '第一章 初遇',
      '第二章 冲突',
    ]);

    const customSplit = splitTxtWithRegex(
      longRes.session.txtSplitSource?.fullText ?? '',
      longTxt.name,
      'utf-16le',
      '^### .+$',
    );
    expect(customSplit.preview.isValidPattern).toBe(true);
    expect(customSplit.chapters.map((chapter) => chapter.title)).toEqual([
      '序章',
      '### 自定义分割第三节',
    ]);

    const invalidSplit = splitTxtWithRegex('正文', longTxt.name, 'utf-8', '[invalid');
    expect(invalidSplit.preview.isValidPattern).toBe(false);
    expect(invalidSplit.preview.patternError).toBeDefined();

    const noSplit = splitTxtWithRegex('整本正文内容', longTxt.name, 'utf-8', '');
    expect(noSplit.chapters).toHaveLength(1);
  });

  it('fails fast on nested ZIP, malicious archives, deep/mixed directory structures, and multi-chapter replace', async () => {
    const mangaCtx = { mode: 'work' as const, workId: 1, contentType: ContentType.Manga };

    const nestedZip = await inspectUploadInput('err-nested', [createNestedZipFixture()], mangaCtx);
    expect(nestedZip.result.canCommit).toBe(false);
    expect(
      nestedZip.result.errors.some(
        (error) => error.code === INSPECTION_ERROR_CODES.ZIP_NESTING_TOO_DEEP,
      ),
    ).toBe(true);

    const fakeRar = await inspectUploadInput('err-rar', [createFakeRarAsZipFixture()], mangaCtx);
    expect(fakeRar.result.canCommit).toBe(false);
    expect(
      fakeRar.result.errors.some(
        (error) => error.code === INSPECTION_ERROR_CODES.UNSUPPORTED_ARCHIVE_FORMAT,
      ),
    ).toBe(true);

    const fake7z = await inspectUploadInput('err-7z', [createFake7zAsZipFixture()], mangaCtx);
    expect(fake7z.result.canCommit).toBe(false);
    expect(
      fake7z.result.errors.some(
        (error) => error.code === INSPECTION_ERROR_CODES.UNSUPPORTED_ARCHIVE_FORMAT,
      ),
    ).toBe(true);

    const bomb3gb = await inspectUploadInput('err-bomb', [createZipBombFixture()], mangaCtx);
    expect(bomb3gb.result.canCommit).toBe(false);
    expect(
      bomb3gb.result.errors.some(
        (error) => error.code === INSPECTION_ERROR_CODES.ZIP_BOMB_DETECTED,
      ),
    ).toBe(true);

    const ratioBomb = await inspectUploadInput(
      'err-ratio',
      [createHighRatioZipBombFixture()],
      mangaCtx,
    );
    expect(ratioBomb.result.canCommit).toBe(false);
    expect(
      ratioBomb.result.errors.some(
        (error) => error.code === INSPECTION_ERROR_CODES.ZIP_BOMB_DETECTED,
      ),
    ).toBe(true);

    const encrypted = await inspectUploadInput('err-enc', [createEncryptedZipFixture()], mangaCtx);
    expect(encrypted.result.canCommit).toBe(false);
    expect(
      encrypted.result.errors.some(
        (error) => error.code === INSPECTION_ERROR_CODES.ENCRYPTED_OR_SPLIT_ARCHIVE,
      ),
    ).toBe(true);

    const splitFile = createFileFromBytes(new Uint8Array([1, 2, 3]), 'release.z01');
    const splitRes = await inspectUploadInput('err-split', [splitFile], mangaCtx);
    expect(splitRes.result.canCommit).toBe(false);
    expect(
      splitRes.result.errors.some(
        (error) => error.code === INSPECTION_ERROR_CODES.ENCRYPTED_OR_SPLIT_ARCHIVE,
      ),
    ).toBe(true);

    const png = createSyntheticPng(16, 16);
    const mixed = await inspectUploadInput(
      'err-mixed',
      [
        createFileFromBytes(png, '01.png', { relativePath: '根/01.png' }),
        createFileFromBytes(png, '02.png', { relativePath: '根/第1话/02.png' }),
      ],
      mangaCtx,
    );
    expect(mixed.result.canCommit).toBe(false);
    expect(
      mixed.result.errors.some(
        (error) => error.code === INSPECTION_ERROR_CODES.MIXED_DIRECTORY_STRUCTURE,
      ),
    ).toBe(true);

    const tooDeepDir = await inspectUploadInput(
      'err-deep-dir',
      [
        createFileFromBytes(png, '01.png', { relativePath: '根/卷1/第1话/01.png' }),
        createFileFromBytes(png, '02.png', { relativePath: '根/卷2/第2话/02.png' }),
      ],
      mangaCtx,
    );
    expect(tooDeepDir.result.canCommit).toBe(false);
    expect(
      tooDeepDir.result.errors.some(
        (error) => error.code === INSPECTION_ERROR_CODES.MIXED_DIRECTORY_STRUCTURE,
      ),
    ).toBe(true);

    const multiZip1 = createFileFromBytes(
      buildRawZip([{ name: '01.png', data: png }]),
      '第1话.zip',
    );
    const multiZip2 = createFileFromBytes(
      buildRawZip([{ name: '01.png', data: png }]),
      '第2话.zip',
    );
    const replaceMulti = await inspectUploadInput('err-replace', [multiZip1, multiZip2], {
      ...mangaCtx,
      replaceChapterId: 5,
    });
    expect(replaceMulti.result.canCommit).toBe(false);
    expect(
      replaceMulti.result.errors.some(
        (error) => error.code === INSPECTION_ERROR_CODES.REPLACE_REQUIRES_SINGLE_CHAPTER,
      ),
    ).toBe(true);

    const mixedSingleDir = [
      createFileFromBytes(png, '001.png', { relativePath: '单话/001.png' }),
      createFileFromBytes(new TextEncoder().encode('说明'), 'readme.txt', {
        relativePath: '单话/readme.txt',
      }),
    ];
    const mixedSingleRes = await inspectUploadInput('work-mixed-single', mixedSingleDir, mangaCtx);
    expect(mixedSingleRes.result.canCommit).toBe(false);
    expect(mixedSingleRes.result.errors[0]?.code).toBe(
      INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
    );
  });
});
