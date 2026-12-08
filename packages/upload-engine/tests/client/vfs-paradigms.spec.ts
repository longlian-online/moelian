import { describe, expect, it, vi } from 'vitest';

import { ContentType } from '@moelian/contracts/common';

import { inspectUploadInput } from '../../src/client/paradigms.ts';
import { splitTxtWithRegex } from '../../src/client/txt-split.ts';
import { INSPECTION_ERROR_CODES } from '../../src/client/types.ts';
import {
  buildRawZip,
  createDualFormatConflictFixture,
  createEncryptedZipFixture,
  createFake7zAsZipFixture,
  createFakeRarAsZipFixture,
  createFileFromBytes,
  createHighRatioZipBombFixture,
  createLongTxtFixture,
  createReleaseBundleZipFixture,
  createSyntheticPng,
  createThreeLevelNestedZipFixture,
  createUtf16NovelBundleFixture,
  createZipBombFixture,
} from '../fixtures/synthetic-builders.ts';

const GIF_1X1_BYTES = new Uint8Array([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00, 0x00, 0x00, 0x00,
  0xff, 0xff, 0xff, 0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00, 0x00, 0x00,
  0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00, 0x3b,
]);

describe('Lazy VFS and 4 standard input paradigms', () => {
  it('inspects 2-level STORE Zip-in-Zip bundle lazily with zero-copy, 0x7075, GB18030, NFD, dirty dir, OS junk, and 999* tail flags', async () => {
    const bundleFile = createReleaseBundleZipFixture();

    const { result, session } = await inspectUploadInput('insp-bundle', [bundleFile], {
      mode: 'inbox',
    });

    expect(result.canCommit).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.paradigm).toBe('A_BUNDLE');
    expect(result.sourceBundleName).toBe('汉化工房九九组261202发布.zip');
    expect(result.items).toHaveLength(3);
    expect(result.ignoredSystemFilesCount).toBe(4);
    expect(result.flaggedTailPageCount).toBe(2);

    const workA = result.items.find((item) => item.title.includes('作品A'));
    expect(workA).toBeDefined();
    expect(workA?.fileCount).toBe(4);
    expect(workA?.flaggedTailPageCount).toBe(2);
    expect(workA?.suggestedMeta?.author).toBe('くずしろ');
    expect(workA?.suggestedMeta?.group).toBe('汉化工房九九组');

    const carTrip = result.items.find((item) => item.title.includes('车旅'));
    expect(carTrip).toBeDefined();
    expect(carTrip?.fileCount).toBe(2);

    const workAEntry = workA ? session.items.get(workA.itemId) : undefined;
    expect(workAEntry).toBeDefined();
    if (!workAEntry) {
      return;
    }
    const contentSession = await workAEntry.reader.open();
    try {
      const names = contentSession.entries.map((entry) => entry.name);
      expect(names).toEqual(['001.png', '002.png', '999-Amor_.png', '999P-胡桃.jpg']);
    } finally {
      await contentSession.close();
    }
  });

  it('supports nested DEFLATE inner chapter zip via single-slot extraction and rejects spoofed GIF in manga mode', async () => {
    const png = createSyntheticPng(16, 16);
    const innerZip = buildRawZip([
      { name: '001.png', data: png, compression: 'deflate' },
      { name: '002.png', data: png, compression: 'deflate' },
    ]);
    const outerDeflateBundle = createFileFromBytes(
      buildRawZip([{ name: '压缩话 01话.zip', data: innerZip, compression: 'deflate' }]),
      'deflate-bundle.zip',
      { type: 'application/zip' },
    );

    const deflateOutcome = await inspectUploadInput('insp-deflate', [outerDeflateBundle], {
      mode: 'inbox',
    });
    expect(deflateOutcome.result.canCommit).toBe(true);
    expect(deflateOutcome.result.items).toHaveLength(1);
    const firstItem = deflateOutcome.result.items[0];
    const firstEntry = firstItem ? deflateOutcome.session.items.get(firstItem.itemId) : undefined;
    expect(firstEntry).toBeDefined();
    if (!firstEntry) {
      return;
    }
    const opened = await firstEntry.reader.open();
    try {
      expect(opened.entries.map((e) => e.name)).toEqual(['001.png', '002.png']);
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
        (e) => e.code === INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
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
    expect(outcome.result.paradigm).toBe('C_MANGA_SINGLE');
    expect(outcome.result.items).toHaveLength(1);
    expect(outcome.result.items[0]?.title).toBe('001');
  });

  it('never reads large STORE outer bundle into RAM during inspect (zero-copy inner EOCD)', async () => {
    const bigPayload = new Uint8Array(512 * 1024);
    bigPayload.set(createSyntheticPng(8, 8), 0);
    const innerZip = buildRawZip([{ name: '001.png', data: bigPayload, compression: 'store' }]);
    const outerZip = buildRawZip([
      { name: '作品大包 01话.zip', data: innerZip, compression: 'store' },
    ]);
    const largeBundle = createFileFromBytes(outerZip, '大合集包.zip', {
      type: 'application/zip',
    });

    const fullReadSpy = vi.spyOn(largeBundle, 'arrayBuffer');
    let bytesReadViaSlices = 0;
    const origSlice = largeBundle.slice.bind(largeBundle);
    vi.spyOn(largeBundle, 'slice').mockImplementation((start, end, contentType) => {
      const sliced = origSlice(start, end, contentType);
      const origArrayBuffer = sliced.arrayBuffer.bind(sliced);
      vi.spyOn(sliced, 'arrayBuffer').mockImplementation(async () => {
        const buf = await origArrayBuffer();
        bytesReadViaSlices += buf.byteLength;
        return buf;
      });
      return sliced;
    });

    const { result } = await inspectUploadInput('insp-large-store', [largeBundle], {
      mode: 'inbox',
    });

    expect(result.canCommit).toBe(true);
    expect(result.items).toHaveLength(1);
    expect(fullReadSpy).not.toHaveBeenCalled();
    expect(bytesReadViaSlices).toBeLessThan(largeBundle.size / 4);
  });

  it('sorts UTF-16 LE Chinese-numeral novel bundle semantically in Paradigm D', async () => {
    const novelBundle = createUtf16NovelBundleFixture();
    const { result } = await inspectUploadInput('insp-novel-zip', [novelBundle], {
      mode: 'work',
      workId: 10,
      contentType: ContentType.Novel,
    });

    expect(result.canCommit).toBe(true);
    expect(result.paradigm).toBe('D_NOVEL');
    expect(result.items.map((item) => item.title)).toEqual([
      '第一章',
      '第二章',
      '第十章',
      '第二十二章',
      '（番外）-第一卷-第一章',
    ]);
    expect(result.items.map((item) => item.sortHint)).toEqual([0, 1, 2, 3, 4]);
  });

  it('detects Paradigm B multi-chapter manga and Paradigm C single/replace manga', async () => {
    const png = createSyntheticPng(16, 16);
    const ch1 = createFileFromBytes(png, '001.png', { relativePath: '作品/第1话/001.png' });
    const ch2 = createFileFromBytes(png, '001.png', { relativePath: '作品/第2话/001.png' });

    const multi = await inspectUploadInput('insp-b', [ch1, ch2], {
      mode: 'work',
      workId: 1,
      contentType: ContentType.Manga,
    });
    expect(multi.result.canCommit).toBe(true);
    expect(multi.result.paradigm).toBe('B_MANGA_MULTI');
    expect(multi.result.items.map((item) => item.title)).toEqual(['第1话', '第2话']);

    const flat1 = createFileFromBytes(png, '01.png');
    const flat2 = createFileFromBytes(png, '02.png');
    const single = await inspectUploadInput('insp-c', [flat1, flat2], {
      mode: 'work',
      workId: 1,
      contentType: ContentType.Manga,
      replaceChapterId: 99,
      replaceChapterTitle: '替换第一话',
    });
    expect(single.result.canCommit).toBe(true);
    expect(single.result.paradigm).toBe('C_MANGA_SINGLE');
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

  it('fails fast on all 7 invalid/malicious archive & directory structures', async () => {
    const nested3 = await inspectUploadInput('err-3lvl', [createThreeLevelNestedZipFixture()], {
      mode: 'inbox',
    });
    expect(nested3.result.canCommit).toBe(false);
    expect(
      nested3.result.errors.some((e) => e.code === INSPECTION_ERROR_CODES.ZIP_NESTING_TOO_DEEP),
    ).toBe(true);

    const fakeRar = await inspectUploadInput('err-rar', [createFakeRarAsZipFixture()], {
      mode: 'inbox',
    });
    expect(fakeRar.result.canCommit).toBe(false);
    expect(
      fakeRar.result.errors.some(
        (e) => e.code === INSPECTION_ERROR_CODES.UNSUPPORTED_ARCHIVE_FORMAT,
      ),
    ).toBe(true);

    const fake7z = await inspectUploadInput('err-7z', [createFake7zAsZipFixture()], {
      mode: 'inbox',
    });
    expect(fake7z.result.canCommit).toBe(false);
    expect(
      fake7z.result.errors.some(
        (e) => e.code === INSPECTION_ERROR_CODES.UNSUPPORTED_ARCHIVE_FORMAT,
      ),
    ).toBe(true);

    const bomb3gb = await inspectUploadInput('err-bomb', [createZipBombFixture()], {
      mode: 'work',
      workId: 1,
      contentType: ContentType.Manga,
    });
    expect(bomb3gb.result.canCommit).toBe(false);
    expect(
      bomb3gb.result.errors.some((e) => e.code === INSPECTION_ERROR_CODES.ZIP_BOMB_DETECTED),
    ).toBe(true);

    const ratioBomb = await inspectUploadInput('err-ratio', [createHighRatioZipBombFixture()], {
      mode: 'work',
      workId: 1,
      contentType: ContentType.Manga,
    });
    expect(ratioBomb.result.canCommit).toBe(false);
    expect(
      ratioBomb.result.errors.some((e) => e.code === INSPECTION_ERROR_CODES.ZIP_BOMB_DETECTED),
    ).toBe(true);

    const encrypted = await inspectUploadInput('err-enc', [createEncryptedZipFixture()], {
      mode: 'work',
      workId: 1,
      contentType: ContentType.Manga,
    });
    expect(encrypted.result.canCommit).toBe(false);
    expect(
      encrypted.result.errors.some(
        (e) => e.code === INSPECTION_ERROR_CODES.ENCRYPTED_OR_SPLIT_ARCHIVE,
      ),
    ).toBe(true);

    const splitFile = createFileFromBytes(new Uint8Array([1, 2, 3]), 'release.z01');
    const splitRes = await inspectUploadInput('err-split', [splitFile], { mode: 'inbox' });
    expect(splitRes.result.canCommit).toBe(false);
    expect(
      splitRes.result.errors.some(
        (e) => e.code === INSPECTION_ERROR_CODES.ENCRYPTED_OR_SPLIT_ARCHIVE,
      ),
    ).toBe(true);

    const png = createSyntheticPng(16, 16);
    const mixed = await inspectUploadInput(
      'err-mixed',
      [
        createFileFromBytes(png, '01.png', { relativePath: '根/01.png' }),
        createFileFromBytes(png, '02.png', { relativePath: '根/第1话/02.png' }),
      ],
      { mode: 'work', workId: 1, contentType: ContentType.Manga },
    );
    expect(mixed.result.canCommit).toBe(false);
    expect(
      mixed.result.errors.some((e) => e.code === INSPECTION_ERROR_CODES.MIXED_DIRECTORY_STRUCTURE),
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
      mode: 'work',
      workId: 1,
      contentType: ContentType.Manga,
      replaceChapterId: 5,
    });
    expect(replaceMulti.result.canCommit).toBe(false);
    expect(
      replaceMulti.result.errors.some(
        (e) => e.code === INSPECTION_ERROR_CODES.REPLACE_REQUIRES_SINGLE_CHAPTER,
      ),
    ).toBe(true);
  });

  it('supports single-chapter & multi-chapter manga directories in inbox mode while rejecting naked loose images', async () => {
    const png = createSyntheticPng(16, 16);

    const singleDirFiles = [
      createFileFromBytes(png, '002.png', {
        relativePath: '【汉化工房九九组】[北斗すい]指尖/002.png',
      }),
      createFileFromBytes(png, '001.png', {
        relativePath: '【汉化工房九九组】[北斗すい]指尖/001.png',
      }),
    ];
    const singleDirRes = await inspectUploadInput('inbox-single-dir', singleDirFiles, {
      mode: 'inbox',
    });
    expect(singleDirRes.result.canCommit).toBe(true);
    expect(singleDirRes.result.paradigm).toBe('C_MANGA_SINGLE');
    expect(singleDirRes.result.sourceBundleName).toBe('【汉化工房九九组】[北斗すい]指尖');
    expect(singleDirRes.result.items).toHaveLength(1);
    expect(singleDirRes.result.items[0]).toMatchObject({
      title: '指尖',
      contentType: ContentType.Manga,
      fileCount: 2,
      suggestedMeta: {
        workTitle: '指尖',
        author: '北斗すい',
        group: '汉化工房九九组',
        rawSourceName: '【汉化工房九九组】[北斗すい]指尖',
      },
    });

    const singleZip = createFileFromBytes(
      buildRawZip([
        { name: '【汉化工房九九组】[北斗すい]指尖/001.png', data: png },
        { name: '【汉化工房九九组】[北斗すい]指尖/002.png', data: png },
      ]),
      '【汉化工房九九组】[北斗すい]指尖.zip',
      { type: 'application/zip' },
    );
    const singleZipRes = await inspectUploadInput('inbox-single-zip', [singleZip], {
      mode: 'inbox',
    });
    expect(singleZipRes.result.canCommit).toBe(true);
    expect(singleZipRes.result.paradigm).toBe('C_MANGA_SINGLE');
    expect(singleZipRes.result.items[0]?.suggestedMeta).toMatchObject({
      workTitle: '指尖',
      author: '北斗すい',
      group: '汉化工房九九组',
    });

    const multiDirFiles = [
      createFileFromBytes(png, '001.png', {
        relativePath: '【汉化工房九九组】[北斗すい]指尖/第1话/001.png',
      }),
      createFileFromBytes(png, '001.png', {
        relativePath: '【汉化工房九九组】[北斗すい]指尖/第2话/001.png',
      }),
    ];
    const multiDirRes = await inspectUploadInput('inbox-multi-dir', multiDirFiles, {
      mode: 'inbox',
    });
    expect(multiDirRes.result.canCommit).toBe(true);
    expect(multiDirRes.result.paradigm).toBe('B_MANGA_MULTI');
    expect(multiDirRes.result.items.map((item) => item.title)).toEqual(['第1话', '第2话']);
    expect(multiDirRes.result.items[0]?.suggestedMeta).toMatchObject({
      workTitle: '指尖',
      author: '北斗すい',
      group: '汉化工房九九组',
    });

    const nakedLoose = [createFileFromBytes(png, '001.png'), createFileFromBytes(png, '002.png')];
    const nakedRes = await inspectUploadInput('inbox-naked-loose', nakedLoose, { mode: 'inbox' });
    expect(nakedRes.result.canCommit).toBe(false);
    expect(nakedRes.result.errors[0]?.code).toBe(INSPECTION_ERROR_CODES.INVALID_PARADIGM_INPUT);
    expect(nakedRes.result.errors[0]?.message).toContain('原地补页');

    const mixedSingleDir = [
      createFileFromBytes(png, '001.png', { relativePath: '单话/001.png' }),
      createFileFromBytes(new TextEncoder().encode('说明'), 'readme.txt', {
        relativePath: '单话/readme.txt',
      }),
    ];
    const mixedSingleRes = await inspectUploadInput('inbox-mixed-single', mixedSingleDir, {
      mode: 'inbox',
    });
    expect(mixedSingleRes.result.canCommit).toBe(false);
    expect(mixedSingleRes.result.errors[0]?.code).toBe(
      INSPECTION_ERROR_CODES.UNSUPPORTED_FILE_FORMAT,
    );
  });
});
