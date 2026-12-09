import { describe, expect, it } from 'vitest';

import { UPLOAD_LIMITS } from '@moelian/contracts/common';

import {
  cleanWorkflowTitle,
  isOsJunkFileName,
  isOsJunkPath,
  normalizeUnicodeName,
  OS_JUNK_DIR_NAMES,
  OS_JUNK_FILE_NAMES,
  parseReleaseName,
} from '../../src/core/index.ts';

describe('title-cleaner', () => {
  it('normalizeUnicodeName 将 macOS NFD 日文/假名归一化为 NFC', () => {
    const nfd = 'くす\u3099しろ';
    expect(nfd).not.toBe('くずしろ');
    expect(normalizeUnicodeName(nfd)).toBe('くずしろ');
  });

  it('系统噪音白名单准确拦截 OS 垃圾路径且不误判正常资源文件名', () => {
    expect(OS_JUNK_FILE_NAMES).toEqual(['.ds_store', 'thumbs.db', 'desktop.ini']);
    expect(OS_JUNK_DIR_NAMES).toEqual(['__macosx']);

    for (const junkFile of ['.DS_Store', 'Thumbs.db', 'desktop.ini', '._001.jpg', '._第一章.txt']) {
      expect(isOsJunkFileName(junkFile)).toBe(true);
    }
    for (const junkPath of [
      '.DS_Store',
      '__MACOSX/._001.jpg',
      '__MACOSX/chapter1/001.jpg',
      'dir/._第一章.txt',
      'Thumbs.db',
      'desktop.ini',
      'a\\Thumbs.db',
    ]) {
      expect(isOsJunkPath(junkPath)).toBe(true);
    }

    for (const validName of ['001.jpg', 'placeholder_1.png', '_cover.jpg', 'chapter/001.webp']) {
      expect(isOsJunkFileName(validName)).toBe(false);
      expect(isOsJunkPath(validName)).toBe(false);
    }
  });

  it('parseReleaseName 与 cleanWorkflowTitle 清洗真实脏目录名、保留内容括号并安全兜底截断', () => {
    expect(parseReleaseName('【改待审】撿垃圾36')).toEqual({
      cleanTitle: '撿垃圾36',
      chapterTitle: '36',
    });
    expect(cleanWorkflowTitle('【改待审】撿垃圾36')).toBe('撿垃圾36');

    expect(parseReleaseName('【待审】DHB 62')).toEqual({
      cleanTitle: 'DHB 62',
      chapterTitle: '62',
    });

    expect(parseReleaseName('车旅 23话 嵌字')).toEqual({
      cleanTitle: '车旅 23话',
      chapterTitle: '23话',
    });

    expect(parseReleaseName('[汉化工房九九组][某作者] 某漫画 第12话 修图.zip')).toEqual({
      cleanTitle: '某漫画 第12话',
      chapterTitle: '第12话',
    });

    expect(parseReleaseName('[作者：小红] 某漫画 23.5话 (上).cbz')).toEqual({
      cleanTitle: '某漫画 23.5话 (上)',
      chapterTitle: '23.5话 (上)',
    });

    expect(parseReleaseName('第一章.txt')).toEqual({
      cleanTitle: '第一章',
      chapterTitle: '第一章',
    });

    expect(parseReleaseName('（番外）-第一卷-第一章.txt')).toEqual({
      cleanTitle: '（番外）-第一卷-第一章',
      chapterTitle: '（番外）-第一卷-第一章',
    });

    expect(parseReleaseName('某漫画 23-1.zip')).toEqual({
      cleanTitle: '某漫画 23-1',
      chapterTitle: '23-1',
    });

    expect(parseReleaseName('某漫画 24-1.zip')).toEqual({
      cleanTitle: '某漫画 24-1',
      chapterTitle: '24-1',
    });

    expect(parseReleaseName('某漫画 23-1话.zip')).toEqual({
      cleanTitle: '某漫画 23-1话',
      chapterTitle: '23-1话',
    });

    expect(parseReleaseName('某漫画 2024-05-01.zip')).toEqual({
      cleanTitle: '某漫画 2024-05-01',
      chapterTitle: '某漫画 2024-05-01',
    });

    expect(parseReleaseName('[修图/嵌字] 某漫画 第1话.zip')).toEqual({
      cleanTitle: '某漫画 第1话',
      chapterTitle: '第1话',
    });

    expect(parseReleaseName('【待审】.zip')).toEqual({
      cleanTitle: '【待审】',
      chapterTitle: '【待审】',
    });

    expect(parseReleaseName('   ')).toEqual({
      cleanTitle: '未命名章节',
      chapterTitle: '未命名章节',
    });

    const longRaw = `${'长标题测试🌸'.repeat(40)}.zip`;
    const truncated = parseReleaseName(longRaw);
    expect(truncated.cleanTitle.length).toBeLessThanOrEqual(UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH);
    expect(truncated.chapterTitle.length).toBeLessThanOrEqual(
      UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH,
    );
    expect(truncated.cleanTitle.isWellFormed()).toBe(true);
  });
});
