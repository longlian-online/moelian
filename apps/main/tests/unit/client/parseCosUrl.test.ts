import { describe, expect, it } from 'vitest';

import {
  getBaseFilenameFromCosUrl,
  parseFilenameIndexes,
  resolveSortedMangaPages,
  sortMangaPagesByFilenameNaturalOrder,
  sortUrlArrayByFilenameNaturalOrder,
} from '~/utils/parseCosUrl';

const BASE_URL = 'https://loc-1308050490.cos.ap-guangzhou.myqcloud.com/path/';
const SIGNATURE = '?q-sign-algorithm=sha1&...';
const createUrl = (filename: string) => `${BASE_URL}${filename}${SIGNATURE}`;
const createStyledUrl = (filename: string, style = 'manga_thumb') =>
  `https://storage.moelian.longlian.online/ExtractManga/w1/c1/${filename}!${style}?token=abc123&t=1766592000`;

describe('getBaseFilenameFromCosUrl', () => {
  it('应该正确提取不带扩展名和签名的文件名', () => {
    const url = `${BASE_URL}01-2.png${SIGNATURE}`;
    expect(getBaseFilenameFromCosUrl(url)).toBe('01-2');
  });

  it('应该处理不带连字符的简单文件名', () => {
    const url = `${BASE_URL}10.jpg${SIGNATURE}`;
    expect(getBaseFilenameFromCosUrl(url)).toBe('10');
  });

  it('应该处理空字符串', () => {
    expect(getBaseFilenameFromCosUrl('')).toBe('');
  });

  it('应该处理没有查询参数的 URL', () => {
    const url = `${BASE_URL}test.gif`;
    expect(getBaseFilenameFromCosUrl(url)).toBe('test');
  });

  it('应该处理没有扩展名的 URL', () => {
    const url = `${BASE_URL}no-extension${SIGNATURE}`;
    expect(getBaseFilenameFromCosUrl(url)).toBe('no-extension');
  });

  it('应该剥离数据万象 !style 后缀与 EdgeOne 鉴权参数并保持自然排序', () => {
    expect(getBaseFilenameFromCosUrl(createStyledUrl('01-2.png', 'cover_sm'))).toBe('01-2');
    expect(getBaseFilenameFromCosUrl(createStyledUrl('000010.webp', 'manga_thumb'))).toBe('000010');
    expect(getBaseFilenameFromCosUrl(createStyledUrl('no-extension', 'cover_md'))).toBe(
      'no-extension',
    );

    const sorted = sortUrlArrayByFilenameNaturalOrder([
      createStyledUrl('10.webp'),
      createStyledUrl('2.webp'),
      createStyledUrl('1-2.webp'),
      createStyledUrl('1-1.webp'),
    ]);
    expect(sorted.map(getBaseFilenameFromCosUrl)).toEqual(['1-1', '1-2', '2', '10']);
  });
});

describe('parseFilenameIndexes', () => {
  it('应该正确解析 X-Y 格式', () => {
    const index = parseFilenameIndexes('5-12');
    expect(index).toEqual({ mainIndex: 5, subIndex: 12 });
  });

  it('应该正确解析 X 格式 (子索引为 0)', () => {
    const index = parseFilenameIndexes('20');
    expect(index).toEqual({ mainIndex: 20, subIndex: 0 });
  });

  it('应该处理带前导零的数字 (X-Y)', () => {
    const index = parseFilenameIndexes('01-05');
    expect(index).toEqual({ mainIndex: 1, subIndex: 5 });
  });

  it('应该处理带前导零的数字 (X)', () => {
    const index = parseFilenameIndexes('007');
    expect(index).toEqual({ mainIndex: 7, subIndex: 0 });
  });

  it('应该处理无效的输入 (返回 0, 0)', () => {
    const index = parseFilenameIndexes('abc-def');
    expect(index).toEqual({ mainIndex: 0, subIndex: 0 });
  });
});

describe('sortUrlArrayByFilenameNaturalOrder', () => {
  it('应该对混合格式的文件名进行正确的自然排序', () => {
    const unsortedUrls = [
      createUrl('1.jpg'),
      createUrl('0-1.png'),
      createUrl('1-0.webp'),
      createUrl('10.jpg'),
      createUrl('0-0.jpg'),
      createUrl('2.png'),
      createUrl('1-5.webp'),
    ];

    const sortedBaseNames = ['0-0', '0-1', '1', '1-0', '1-5', '2', '10'];

    const sortedUrls = sortUrlArrayByFilenameNaturalOrder(unsortedUrls);

    const resultBaseNames = sortedUrls.map(getBaseFilenameFromCosUrl);

    expect(resultBaseNames).toEqual(sortedBaseNames);
  });

  it('应该正确处理三位数和两位数的排序', () => {
    const unsortedUrls = [
      createUrl('100.jpg'),
      createUrl('5.jpg'),
      createUrl('10.jpg'),
      createUrl('99.jpg'),
    ];
    const expectedBaseNames = ['5', '10', '99', '100'];

    const sortedUrls = sortUrlArrayByFilenameNaturalOrder(unsortedUrls);
    const resultBaseNames = sortedUrls.map(getBaseFilenameFromCosUrl);

    expect(resultBaseNames).toEqual(expectedBaseNames);
  });

  it('应该正确处理混合页码和子页码的排序', () => {
    const unsortedUrls = [
      createUrl('1-2.jpg'),
      createUrl('1-10.jpg'),
      createUrl('10-1.jpg'),
      createUrl('10-2.jpg'),
      createUrl('1-1.jpg'),
    ];
    const expectedBaseNames = ['1-1', '1-2', '1-10', '10-1', '10-2'];

    const sortedUrls = sortUrlArrayByFilenameNaturalOrder(unsortedUrls);
    const resultBaseNames = sortedUrls.map(getBaseFilenameFromCosUrl);

    expect(resultBaseNames).toEqual(expectedBaseNames);
  });

  it('应该返回空数组当传入空数组时', () => {
    expect(sortUrlArrayByFilenameNaturalOrder([])).toEqual([]);
  });

  it('应该返回空数组当传入 null 时', () => {
    expect(sortUrlArrayByFilenameNaturalOrder(null)).toEqual([]);
  });
});

describe('sortMangaPagesByFilenameNaturalOrder & resolveSortedMangaPages', () => {
  it('按自然序排序漫画页对象时保持 url 与宽高绑定不漂移', () => {
    const pages = [
      { url: createUrl('10.webp'), width: 1000, height: 1500 },
      { url: createUrl('2.webp'), width: 800, height: 4000 },
      { url: createUrl('1.webp') },
    ];
    const sorted = sortMangaPagesByFilenameNaturalOrder(pages);
    expect(sorted).toEqual([
      { url: createUrl('1.webp') },
      { url: createUrl('2.webp'), width: 800, height: 4000 },
      { url: createUrl('10.webp'), width: 1000, height: 1500 },
    ]);
    expect(pages[0]?.url).toBe(createUrl('10.webp'));
  });

  it('缺失 pages 时从 urls 降级派生有序页对象', () => {
    const resolved = resolveSortedMangaPages(undefined, [
      createUrl('10.webp'),
      createUrl('2.webp'),
    ]);
    expect(resolved).toEqual([{ url: createUrl('2.webp') }, { url: createUrl('10.webp') }]);
  });
});
