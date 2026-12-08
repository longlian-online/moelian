import { describe, expect, it } from 'vitest';

import {
  compareChapterTitles,
  compareCjkNatural,
  parseChapterSortKey,
  parseChineseNumeral,
} from '../../src/core/index.ts';

describe('cjk-sort', () => {
  it('parseChineseNumeral 覆盖零至万、简繁体、口语略位、纯位串及非法输入矩阵', () => {
    const validCases: ReadonlyArray<readonly [string, number]> = [
      ['零', 0],
      ['〇', 0],
      ['○', 0],
      ['一', 1],
      ['二', 2],
      ['两', 2],
      ['兩', 2],
      ['九', 9],
      ['十', 10],
      ['十一', 11],
      ['十九', 19],
      ['二十', 20],
      ['二十二', 22],
      ['二十九', 29],
      ['九十九', 99],
      ['一百', 100],
      ['一百零一', 101],
      ['一百一十', 110],
      ['一百二', 120],
      ['两百五', 250],
      ['一千零二', 1002],
      ['一千零五', 1005],
      ['两千五', 2500],
      ['一万', 10_000],
      ['一万二', 12_000],
      ['一万零五', 10_005],
      ['一万二千三百四十五', 12_345],
      ['兩萬', 20_000],
      ['二零二六', 2026],
      ['一二三', 123],
    ];
    for (const [input, expected] of validCases) {
      expect(parseChineseNumeral(input)).toBe(expected);
    }

    const invalidCases = [
      '',
      '   ',
      'abc',
      '第一',
      '123',
      '十十',
      '百百',
      '百千',
      '一百千',
      '十百',
      '百',
      '千',
      '万',
      '一百零',
      '一百零零一',
      '零十',
      '一二百',
      '一万一万',
      '一万零',
      '十零一',
      '一百零十',
    ];
    for (const invalid of invalidCases) {
      expect(parseChineseNumeral(invalid)).toBeNull();
    }
  });

  it('精确还原真实小说样本 23 章（序章 + 第一章..第二十二章 + 顶层番外）顺序', () => {
    const expected = [
      '序章',
      '第一章',
      '第二章',
      '第三章',
      '第四章',
      '第五章',
      '第六章',
      '第七章',
      '第八章',
      '第九章',
      '第十章',
      '第十一章',
      '第十二章',
      '第十三章',
      '第十四章',
      '第十五章',
      '第十六章',
      '第十七章',
      '第十八章',
      '第十九章',
      '第二十章',
      '第二十一章',
      '第二十二章',
      '（番外）-第一卷-第一章',
    ];
    const shuffled = [
      '第十章',
      '（番外）-第一卷-第一章',
      '第二章',
      '第二十二章',
      '第一章',
      '第十一章',
      '序章',
      '第二十章',
      '第三章',
      '第十九章',
      '第八章',
      '第十二章',
      '第五章',
      '第十五章',
      '第七章',
      '第二十一章',
      '第四章',
      '第十四章',
      '第九章',
      '第十八章',
      '第六章',
      '第十三章',
      '第十七章',
      '第十六章',
    ];

    expect(shuffled.toSorted(compareChapterTitles)).toEqual(expected);
    expect(parseChapterSortKey('（番外）-第一卷-第一章')).toMatchObject({
      sectionRank: 4,
      volume: 1,
      chapter: 1,
    });
  });

  it('正确排序多卷、卷后记/附录、小数话、其N/上中下及连字符子节', () => {
    const mixed = [
      '9卷',
      '8卷后记',
      '1卷附录',
      '8卷',
      '1卷 第2话',
      '1卷 第1话',
      '1卷',
      '23话其2',
      '23.5话',
      '23话其1',
      '23话',
      '24话',
      '23话下',
      '23话上',
    ];
    const sorted = mixed.toSorted(compareChapterTitles);

    // 无卷号话段排在卷号段前，内部严格按 23话 < 其1/上 < 其2 < 下 < 23.5话 < 24话
    expect(sorted.indexOf('23话')).toBeLessThan(sorted.indexOf('23话其1'));
    expect(sorted.indexOf('23话')).toBeLessThan(sorted.indexOf('23话上'));
    expect(sorted.indexOf('23话其1')).toBeLessThan(sorted.indexOf('23话其2'));
    expect(sorted.indexOf('23话其2')).toBeLessThan(sorted.indexOf('23话下'));
    expect(sorted.indexOf('23话下')).toBeLessThan(sorted.indexOf('23.5话'));
    expect(sorted.indexOf('23.5话')).toBeLessThan(sorted.indexOf('24话'));

    // 卷内严格按 1卷 < 1卷 第1话 < 1卷 第2话 < 1卷附录 < 8卷 < 8卷后记 < 9卷
    expect(sorted.indexOf('1卷')).toBeLessThan(sorted.indexOf('1卷 第1话'));
    expect(sorted.indexOf('1卷 第1话')).toBeLessThan(sorted.indexOf('1卷 第2话'));
    expect(sorted.indexOf('1卷 第2话')).toBeLessThan(sorted.indexOf('1卷附录'));
    expect(sorted.indexOf('1卷附录')).toBeLessThan(sorted.indexOf('8卷'));
    expect(sorted.indexOf('8卷')).toBeLessThan(sorted.indexOf('8卷后记'));
    expect(sorted.indexOf('8卷后记')).toBeLessThan(sorted.indexOf('9卷'));

    expect(parseChapterSortKey('23-1')).toMatchObject({ chapter: 23, part: 1 });
    expect(parseChapterSortKey('23-2')).toMatchObject({ chapter: 23, part: 2 });
    expect(parseChapterSortKey('第23-1话')).toMatchObject({ chapter: 23, part: 1 });
    expect(parseChapterSortKey('23-2话')).toMatchObject({ chapter: 23, part: 2 });
    expect(parseChapterSortKey('2024-05-01 第3话')).toMatchObject({ chapter: 3, part: 0 });
    expect(parseChapterSortKey('2024-01-15 第12话')).toMatchObject({ chapter: 12, part: 0 });
    expect(parseChapterSortKey('第3话 2026-12')).toMatchObject({ chapter: 3, part: 0 });
    expect(parseChapterSortKey('作品1-2 第10话')).toMatchObject({ chapter: 10, part: 0 });
    expect(parseChapterSortKey('作品2025 第8卷')).toMatchObject({ volume: 8, chapter: null });
    expect(parseChapterSortKey('999 第1卷')).toMatchObject({ volume: 1, chapter: null });
    expect(
      ['作品2025 第8卷 第2话', '作品2025 第8卷 第1话', '作品2025 第8卷'].toSorted(
        compareChapterTitles,
      ),
    ).toEqual(['作品2025 第8卷', '作品2025 第8卷 第1话', '作品2025 第8卷 第2话']);

    expect(parseChapterSortKey('某漫画SP1')).toMatchObject({ sectionRank: 4, chapter: 1 });
    expect(parseChapterSortKey('某漫画EX')).toMatchObject({ sectionRank: 4, chapter: null });
    expect(parseChapterSortKey('第1卷 漫画EX')).toMatchObject({
      sectionRank: 1,
      volume: 1,
      volumeSubRank: 5,
    });
    expect(
      ['第1卷 后记', '第1卷 终章', '第1卷 第2话', '第1卷 第1话', '第1卷 序章'].toSorted(
        compareChapterTitles,
      ),
    ).toEqual(['第1卷 序章', '第1卷 第1话', '第1卷 第2话', '第1卷 终章', '第1卷 后记']);

    expect(parseChapterSortKey('撿垃圾36')).toMatchObject({ chapter: 36, part: 0 });
    expect(parseChapterSortKey('DHB 62')).toMatchObject({ chapter: 62, part: 0 });
    expect(parseChapterSortKey('001')).toMatchObject({ chapter: 1, part: 0 });
    expect(parseChapterSortKey('第1卷 序章')).toMatchObject({
      sectionRank: 1,
      volume: 1,
      volumeSubRank: 0,
    });
  });

  it('compareCjkNatural 准确排序多级路径、中文序数与真实漫画尾页文件名', () => {
    expect(['第10章/2.png', '第2章/10.png', '第2章/2.png'].toSorted(compareCjkNatural)).toEqual([
      '第2章/2.png',
      '第2章/10.png',
      '第10章/2.png',
    ]);

    expect(
      [
        '999-Amor_.jpg',
        '10.jpg',
        '2.jpg',
        '990P-《合创少女》.jpg',
        '1.jpg',
        '001.jpg',
        '998Amor  拷贝.jpg',
      ].toSorted(compareCjkNatural),
    ).toEqual([
      '001.jpg',
      '1.jpg',
      '2.jpg',
      '10.jpg',
      '990P-《合创少女》.jpg',
      '998Amor  拷贝.jpg',
      '999-Amor_.jpg',
    ]);
  });

  it('满足严格弱序反对称性、传递性与不同初始排列结果一致性', () => {
    const samples = [
      '序章',
      '第一章',
      '第二章',
      '第十章',
      '1卷',
      '1卷 序章',
      '1卷 第1话',
      '1卷 第2话',
      '1卷附录',
      '8卷',
      '8卷后记',
      '9卷',
      '23话',
      '23话其1',
      '23话上',
      '23话其2',
      '23话下',
      '23-1',
      '23-2',
      '23.5话',
      '24话',
      '终章',
      '后记',
      'SP1',
      '（番外）-第一卷-第一章',
      '撿垃圾36',
      'DHB 62',
    ];

    for (const cmp of [compareChapterTitles, compareCjkNatural]) {
      for (const x of samples) {
        expect(cmp(x, x)).toBe(0);
        for (const y of samples) {
          const xy = Math.sign(cmp(x, y));
          const yx = Math.sign(cmp(y, x));
          expect(xy).toBe(yx === 0 ? 0 : -yx);
        }
      }

      for (const x of samples) {
        for (const y of samples) {
          if (cmp(x, y) > 0) continue;
          for (const z of samples) {
            if (cmp(y, z) > 0) continue;
            expect(cmp(x, z)).toBeLessThanOrEqual(0);
          }
        }
      }

      const forward = samples.toSorted(cmp);
      const reversed = samples.toReversed().toSorted(cmp);
      const rotated = [...samples.slice(7), ...samples.slice(0, 7)].toSorted(cmp);
      expect(reversed).toEqual(forward);
      expect(rotated).toEqual(forward);
    }
  });
});
