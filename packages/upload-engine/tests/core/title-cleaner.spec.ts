import { describe, expect, it } from 'vitest';

import { SuggestedWorkMetaSchema, UPLOAD_LIMITS } from '@moelian/contracts/common';

import {
  cleanWorkflowTitle,
  isOsJunkFileName,
  isOsJunkPath,
  normalizeUnicodeName,
  OS_JUNK_DIR_NAMES,
  OS_JUNK_FILE_NAMES,
  parseBundleMeta,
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

  it('parseBundleMeta 精确区分真实汉化组合集包、单作小说包与带括号作品目录名', () => {
    expect(parseBundleMeta('汉化工房九九组261202发布.zip')).toEqual({
      group: '汉化工房九九组',
      rawSourceName: '汉化工房九九组261202发布.zip',
    });
    expect(parseBundleMeta('吸血鬼小姐的终极修罗场.zip')).toEqual({
      workTitle: '吸血鬼小姐的终极修罗场',
      rawSourceName: '吸血鬼小姐的终极修罗场.zip',
    });
    expect(parseBundleMeta('【汉化工房九九组】[北斗すい]指尖')).toEqual({
      workTitle: '指尖',
      author: '北斗すい',
      group: '汉化工房九九组',
      rawSourceName: '【汉化工房九九组】[北斗すい]指尖',
    });
    expect(parseBundleMeta('【汉化工房九九组】261202发布.zip')).toEqual({
      group: '汉化工房九九组',
      rawSourceName: '【汉化工房九九组】261202发布.zip',
    });
    expect(
      parseReleaseName('第1话', {
        fallbackGroup: '汉化工房九九组',
        fallbackAuthor: '北斗すい',
        fallbackWorkTitle: '指尖',
      }),
    ).toEqual({
      cleanTitle: '第1话',
      chapterTitle: '第1话',
      suggestedMeta: {
        workTitle: '指尖',
        author: '北斗すい',
        group: '汉化工房九九组',
        rawSourceName: '第1话',
      },
    });
    expect(SuggestedWorkMetaSchema.parse(parseBundleMeta('汉化工房九九组261202发布.zip'))).toEqual({
      group: '汉化工房九九组',
      rawSourceName: '汉化工房九九组261202发布.zip',
    });
  });

  it('parseReleaseName 与 cleanWorkflowTitle 清洗真实脏目录名、保留内容括号并安全兜底截断', () => {
    expect(parseReleaseName('【改待审】撿垃圾36')).toEqual({
      cleanTitle: '撿垃圾36',
      chapterTitle: '36',
      suggestedMeta: {
        workTitle: '撿垃圾',
        rawSourceName: '【改待审】撿垃圾36',
      },
    });
    expect(cleanWorkflowTitle('【改待审】撿垃圾36')).toBe('撿垃圾36');

    expect(parseReleaseName('【待审】DHB 62')).toEqual({
      cleanTitle: 'DHB 62',
      chapterTitle: '62',
      suggestedMeta: {
        workTitle: 'DHB',
        rawSourceName: '【待审】DHB 62',
      },
    });

    expect(parseReleaseName('车旅 23话 嵌字')).toEqual({
      cleanTitle: '车旅 23话',
      chapterTitle: '23话',
      suggestedMeta: {
        workTitle: '车旅',
        rawSourceName: '车旅 23话 嵌字',
      },
    });

    expect(parseReleaseName('[汉化工房九九组][某作者] 某漫画 第12话 修图.zip')).toEqual({
      cleanTitle: '某漫画 第12话',
      chapterTitle: '第12话',
      suggestedMeta: {
        workTitle: '某漫画',
        author: '某作者',
        group: '汉化工房九九组',
        rawSourceName: '[汉化工房九九组][某作者] 某漫画 第12话 修图.zip',
      },
    });

    expect(parseReleaseName('[作者：小红] 某漫画 23.5话 (上).cbz')).toEqual({
      cleanTitle: '某漫画 23.5话 (上)',
      chapterTitle: '23.5话 (上)',
      suggestedMeta: {
        workTitle: '某漫画',
        author: '小红',
        rawSourceName: '[作者：小红] 某漫画 23.5话 (上).cbz',
      },
    });

    expect(
      parseReleaseName('第一章.txt', {
        fallbackGroup: '汉化工房九九组',
        fallbackWorkTitle: '吸血鬼小姐的终极修罗场',
      }),
    ).toEqual({
      cleanTitle: '第一章',
      chapterTitle: '第一章',
      suggestedMeta: {
        workTitle: '吸血鬼小姐的终极修罗场',
        group: '汉化工房九九组',
        rawSourceName: '第一章.txt',
      },
    });

    expect(parseReleaseName('（番外）-第一卷-第一章.txt')).toEqual({
      cleanTitle: '（番外）-第一卷-第一章',
      chapterTitle: '（番外）-第一卷-第一章',
      suggestedMeta: {
        rawSourceName: '（番外）-第一卷-第一章.txt',
      },
    });

    expect(parseReleaseName('某漫画 23-1.zip')).toEqual({
      cleanTitle: '某漫画 23-1',
      chapterTitle: '23-1',
      suggestedMeta: {
        workTitle: '某漫画',
        rawSourceName: '某漫画 23-1.zip',
      },
    });

    expect(parseReleaseName('某漫画 24-1.zip')).toEqual({
      cleanTitle: '某漫画 24-1',
      chapterTitle: '24-1',
      suggestedMeta: {
        workTitle: '某漫画',
        rawSourceName: '某漫画 24-1.zip',
      },
    });

    expect(parseReleaseName('某漫画 23-1话.zip')).toEqual({
      cleanTitle: '某漫画 23-1话',
      chapterTitle: '23-1话',
      suggestedMeta: {
        workTitle: '某漫画',
        rawSourceName: '某漫画 23-1话.zip',
      },
    });

    expect(parseReleaseName('某漫画 2024-05-01.zip')).toEqual({
      cleanTitle: '某漫画 2024-05-01',
      chapterTitle: '某漫画 2024-05-01',
      suggestedMeta: {
        rawSourceName: '某漫画 2024-05-01.zip',
      },
    });

    expect(parseReleaseName('[修图/嵌字] 某漫画 第1话.zip')).toEqual({
      cleanTitle: '某漫画 第1话',
      chapterTitle: '第1话',
      suggestedMeta: {
        workTitle: '某漫画',
        rawSourceName: '[修图/嵌字] 某漫画 第1话.zip',
      },
    });

    expect(
      parseReleaseName('第一章.txt', {
        fallbackGroup: 'くす\u3099しろ汉化组',
        fallbackWorkTitle: 'くす\u3099しろ',
      }),
    ).toEqual({
      cleanTitle: '第一章',
      chapterTitle: '第一章',
      suggestedMeta: {
        workTitle: 'くずしろ',
        group: 'くずしろ汉化组',
        rawSourceName: '第一章.txt',
      },
    });

    expect(parseReleaseName('【待审】.zip')).toEqual({
      cleanTitle: '【待审】',
      chapterTitle: '【待审】',
      suggestedMeta: {
        rawSourceName: '【待审】.zip',
      },
    });

    expect(parseReleaseName('   ')).toEqual({
      cleanTitle: '未命名章节',
      chapterTitle: '未命名章节',
      suggestedMeta: {},
    });

    const longRaw = `${'长标题测试🌸'.repeat(40)}.zip`;
    const truncated = parseReleaseName(longRaw);
    expect(truncated.cleanTitle.length).toBeLessThanOrEqual(UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH);
    expect(truncated.chapterTitle.length).toBeLessThanOrEqual(
      UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH,
    );
    expect(truncated.cleanTitle.isWellFormed()).toBe(true);
    expect(SuggestedWorkMetaSchema.safeParse(truncated.suggestedMeta).success).toBe(true);
  });
});
