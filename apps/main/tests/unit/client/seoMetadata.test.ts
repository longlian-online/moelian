import { describe, expect, it } from 'vitest';

import { ROBOTS_DISALLOWED_PATHS } from '#shared/seo/indexability';
import { siteMeta } from '#shared/seo/site-meta';
import { ContentType, LengthType, SerialStatus, TagKind } from '@moelian/contracts/common';
import {
  buildClassifyOverviewSeoDescription,
  buildClassifyTagSeoDescription,
  buildListSeoDescription,
  buildWorkOgDescription,
  buildWorkSeoDescription,
  extractSeoGenreTags,
  formatClassifyTagHeading,
  formatClassifyTagTitle,
  formatPageTitle,
  formatWorkTitle,
  SEO_SECTION_TITLES,
  truncateSeoDescription,
} from '~/lib/seo/metadata';
import {
  buildCanonicalUrl,
  normalizeCanonicalPath,
  resolveTagCanonicalPath,
  resolveWorkCanonicalPath,
  resolveWorkSeoCoverUrl,
  toAbsoluteUrl,
} from '~/lib/seo/url';

describe('SEO URL 与规范路径清洗', () => {
  it('normalizeCanonicalPath 清洗查询串、锚点、尾斜杠与大小写并保留转义编码', () => {
    expect(normalizeCanonicalPath('/')).toBe('/');
    expect(normalizeCanonicalPath('///')).toBe('/');
    expect(normalizeCanonicalPath('/MANGA/?tags=校园#top')).toBe('/manga');
    expect(normalizeCanonicalPath('Novel//42/')).toBe('/novel/42');
    expect(normalizeCanonicalPath('/Classify/12/?type=Manga')).toBe('/classify/12');
    expect(normalizeCanonicalPath('/tag/%e6%a0%a1%e5%9b%ad/')).toBe('/tag/%E6%A0%A1%E5%9B%AD');
  });

  it('buildCanonicalUrl 与 toAbsoluteUrl 规范生成绝对地址', () => {
    expect(buildCanonicalUrl('https://moelian.longlian.online/', '/MANGA/10/?utm=1')).toBe(
      'https://moelian.longlian.online/manga/10',
    );
    expect(buildCanonicalUrl('https://moelian.longlian.online', '/')).toBe(
      'https://moelian.longlian.online/',
    );
    expect(toAbsoluteUrl('https://moelian.longlian.online/', '/icons/pwa-512.png')).toBe(
      'https://moelian.longlian.online/icons/pwa-512.png',
    );
    expect(
      toAbsoluteUrl(
        'https://moelian.longlian.online',
        'https://storage.moelian.longlian.online/Cover/a.webp!cover_share',
      ),
    ).toBe('https://storage.moelian.longlian.online/Cover/a.webp!cover_share');
  });

  it('resolveWorkSeoCoverUrl 优先 Tier 1 shareCoverUrl 且不附加查询串', () => {
    const origin = 'https://moelian.longlian.online';
    expect(
      resolveWorkSeoCoverUrl(
        {
          shareCoverUrl: 'https://storage.moelian.longlian.online/Cover/a.webp!cover_share',
          coverUrl: 'https://storage.moelian.longlian.online/Cover/a.webp!cover_md',
        },
        origin,
        '/icons/pwa-512.png',
      ),
    ).toBe('https://storage.moelian.longlian.online/Cover/a.webp!cover_share');

    expect(
      resolveWorkSeoCoverUrl(
        {
          shareCoverUrl: null,
          coverUrl: 'https://storage.moelian.longlian.online/Cover/a.webp!cover_md',
        },
        origin,
        '/icons/pwa-512.png',
      ),
    ).toBe('https://storage.moelian.longlian.online/Cover/a.webp!cover_md');

    expect(
      resolveWorkSeoCoverUrl({ shareCoverUrl: null, coverUrl: '' }, origin, '/icons/pwa-512.png'),
    ).toBe('https://moelian.longlian.online/icons/pwa-512.png');

    expect(resolveWorkCanonicalPath(ContentType.Manga, 12)).toBe('/manga/12');
    expect(resolveWorkCanonicalPath('novel', 8)).toBe('/novel/8');
    expect(resolveTagCanonicalPath(5)).toBe('/classify/5');
    expect(ROBOTS_DISALLOWED_PATHS).not.toContain('/search');
    expect(ROBOTS_DISALLOWED_PATHS).not.toContain('/shelf');
    expect(ROBOTS_DISALLOWED_PATHS).not.toContain('/setting');
    expect(ROBOTS_DISALLOWED_PATHS).toContain('/*?tags=');
    expect(ROBOTS_DISALLOWED_PATHS).toContain('/*?sort=');
    expect(ROBOTS_DISALLOWED_PATHS).toContain('/*?length=');
    expect(ROBOTS_DISALLOWED_PATHS).toContain('/*?status=');
    expect(ROBOTS_DISALLOWED_PATHS).toContain('/*?page=');
  });
});

describe('SEO 标题与简介纯函数', () => {
  it('formatPageTitle、formatWorkTitle 与 formatClassifyTagTitle 统一站名前后缀格式与可选 STAFF', () => {
    expect(formatPageTitle('', 'prefix')).toBe('moelian');
    expect(formatPageTitle('moelian', 'prefix')).toBe('moelian');
    expect(formatPageTitle('moelian - ', 'prefix')).toBe('moelian');
    expect(formatPageTitle(' - moelian', 'prefix')).toBe('moelian');
    expect(formatPageTitle(SEO_SECTION_TITLES.manga, 'prefix')).toBe('moelian - 百合漫画');
    expect(formatPageTitle(SEO_SECTION_TITLES.novel, 'prefix')).toBe('moelian - 百合小说');
    expect(formatPageTitle(SEO_SECTION_TITLES.classify, 'prefix')).toBe('moelian - 作品分类');
    expect(formatPageTitle('moelian - 百合漫画', 'prefix')).toBe('moelian - 百合漫画');
    expect(formatPageTitle('百合漫画 - moelian', 'prefix')).toBe('moelian - 百合漫画');

    expect(formatPageTitle('')).toBe('moelian');
    expect(formatPageTitle('moelian')).toBe('moelian');
    expect(formatPageTitle(' - moelian')).toBe('moelian');
    expect(formatPageTitle('百合漫画')).toBe('百合漫画 - moelian');
    expect(formatPageTitle('百合漫画 - moelian')).toBe('百合漫画 - moelian');

    expect(formatWorkTitle({ title: '终将成为你', author: '仲谷鳰', group: '星尘汉化组' })).toBe(
      '终将成为你 - 仲谷鳰 - 星尘汉化组 - moelian',
    );
    expect(formatWorkTitle({ title: '终将成为你', author: '仲谷鳰', group: '   ' })).toBe(
      '终将成为你 - 仲谷鳰 - moelian',
    );
    expect(formatWorkTitle({ title: '终将成为你', author: '仲谷鳰', group: null })).toBe(
      '终将成为你 - 仲谷鳰 - moelian',
    );

    expect(formatClassifyTagHeading(['校园'])).toBe('校园 - 作品分类');
    expect(formatClassifyTagTitle(['校园'])).toBe('校园 - 作品分类 - moelian');
    expect(formatClassifyTagTitle(['HE'])).toBe('HE - 作品分类 - moelian');
    expect(formatClassifyTagTitle(['校园', '日常'])).toBe('校园、日常 - 作品分类 - moelian');
    expect(formatClassifyTagTitle([])).toBe('全部作品 - 作品分类 - moelian');
  });

  it('extractSeoGenreTags 严格过滤 Ending 结局标签并去重', () => {
    expect(
      extractSeoGenreTags([
        { name: '校园', kind: TagKind.Genre },
        { name: 'HE', kind: TagKind.Ending },
        { name: '校园', kind: TagKind.Genre },
        { name: '  奇幻  ', kind: TagKind.Genre },
        { name: 'BE', kind: TagKind.Ending },
      ]),
    ).toEqual(['校园', '奇幻']);
  });

  it('buildWorkSeoDescription 输出紧凑状态头加简介正文、限制题材标签数、控制中文摘要上限且绝不泄露结局标签', () => {
    const full = buildWorkSeoDescription({
      contentType: ContentType.Manga,
      lengthType: LengthType.Long,
      serialStatus: SerialStatus.Completed,
      description: '不明白喜欢的心情，却被你温柔牵引。',
      tags: [
        { name: '校园', kind: TagKind.Genre },
        { name: '恋爱', kind: TagKind.Genre },
        { name: '日常', kind: TagKind.Genre },
        { name: '治愈', kind: TagKind.Genre },
        { name: 'HE', kind: TagKind.Ending },
      ],
      publishedChapterCount: 45,
    });
    expect(full).toBe(
      '长篇漫画·已完结·共45话（校园、恋爱、日常）。不明白喜欢的心情，却被你温柔牵引。',
    );
    expect(full).not.toContain('治愈');
    expect(full).not.toContain('HE');

    const minimal = buildWorkSeoDescription({
      contentType: ContentType.Novel,
      lengthType: LengthType.Short,
      serialStatus: SerialStatus.Serializing,
      description: '   ',
      tags: [{ name: 'OE', kind: TagKind.Ending }],
      publishedChapterCount: 0,
    });
    expect(minimal).toBe('短篇小说·连载中。');
    expect(minimal).not.toContain('OE');
    expect(minimal).not.toContain('（');

    const longSynopsis = buildWorkSeoDescription({
      contentType: ContentType.Manga,
      lengthType: LengthType.Long,
      serialStatus: SerialStatus.Serializing,
      description: '故'.repeat(120),
      tags: [{ name: '校园', kind: TagKind.Genre }],
      publishedChapterCount: 12,
    });
    expect(longSynopsis.endsWith('…')).toBe(true);
    const graphemeCount = [
      ...new Intl.Segmenter('zh-CN', { granularity: 'grapheme' }).segment(longSynopsis),
    ].length;
    expect(graphemeCount).toBeLessThanOrEqual(90);
  });

  it('buildWorkOgDescription 优先展示简介正文，无简介时输出紧凑状态元信息且不泄露结局标签', () => {
    expect(
      buildWorkOgDescription({
        contentType: ContentType.Manga,
        lengthType: LengthType.Long,
        serialStatus: SerialStatus.Completed,
        description: '  不明白喜欢的心情，\n却被你温柔牵引。  ',
        tags: [
          { name: '校园', kind: TagKind.Genre },
          { name: 'HE', kind: TagKind.Ending },
        ],
        publishedChapterCount: 45,
      }),
    ).toBe('不明白喜欢的心情， 却被你温柔牵引。');

    const fallback = buildWorkOgDescription({
      contentType: ContentType.Manga,
      lengthType: LengthType.Long,
      serialStatus: SerialStatus.Completed,
      description: '   ',
      tags: [
        { name: '校园', kind: TagKind.Genre },
        { name: 'HE', kind: TagKind.Ending },
      ],
      publishedChapterCount: 45,
    });
    expect(fallback).toBe('长篇漫画·已完结·共45话（校园）。');
    expect(fallback).not.toContain('HE');
  });

  it('truncateSeoDescription 按字素簇安全截断不劈裂多字节字符与复合表情', () => {
    expect(truncateSeoDescription('短文本', 10)).toBe('短文本');
    const withEmoji = '🌸🌸🌸🌸🌸🌸🌸🌸';
    expect(truncateSeoDescription(withEmoji, 5)).toBe('🌸🌸🌸🌸…');
    expect(truncateSeoDescription('👩‍❤️‍👩👩‍❤️‍👩👩‍❤️‍👩', 2)).toBe('👩‍❤️‍👩…');
    expect(truncateSeoDescription('前缀内容，后续更多', 6)).toBe('前缀内容…');
  });

  it('列表与分类摘要复用真源、去重限长并正确拼接动态标签、作品数与代表作', () => {
    const mangaDesc = buildListSeoDescription('manga');
    const novelDesc = buildListSeoDescription('novel');
    expect(mangaDesc).toBe(siteMeta.description);
    expect(novelDesc.length).toBeGreaterThan(0);
    expect(novelDesc).not.toBe(mangaDesc);
    expect(buildClassifyOverviewSeoDescription().length).toBeGreaterThan(0);

    const overviewWithTags = buildClassifyOverviewSeoDescription([
      '校园',
      '日常',
      '恋爱',
      '奇幻',
      '校园',
      '科幻',
    ]);
    expect(overviewWithTags).toContain('校园、日常、恋爱、奇幻');
    expect(overviewWithTags).not.toContain('科幻');

    const tagWithMore = buildClassifyTagSeoDescription(['校园', '校园'], 18, [
      '作品A',
      '作品A',
      '作品B',
      '作品C',
    ]);
    expect(tagWithMore).toContain('18');
    expect(tagWithMore).toContain('校园');
    expect(tagWithMore).toContain('《作品A》《作品B》等');
    expect(tagWithMore).not.toContain('作品C');

    const tagExact = buildClassifyTagSeoDescription(['校园'], 1, ['作品A']);
    expect(tagExact).toContain('《作品A》');
    expect(tagExact).not.toContain('《作品A》等');

    const tagSamplesWithoutTotal = buildClassifyTagSeoDescription(['校园'], undefined, [
      '作品A',
      '作品A',
      '作品B',
      '作品C',
    ]);
    expect(tagSamplesWithoutTotal).toContain('校园');
    expect(tagSamplesWithoutTotal).toContain('《作品A》《作品B》等');
    expect(tagSamplesWithoutTotal).not.toContain('作品C');

    const longTagDesc = buildClassifyTagSeoDescription(['校园'], 12, ['长'.repeat(100)]);
    expect(longTagDesc.endsWith('…')).toBe(true);
    const graphemeCount = [
      ...new Intl.Segmenter('zh-CN', { granularity: 'grapheme' }).segment(longTagDesc),
    ].length;
    expect(graphemeCount).toBeLessThanOrEqual(90);

    expect(buildClassifyTagSeoDescription(['校园'], 12)).toContain('12');
    expect(buildClassifyTagSeoDescription(['校园'])).toContain('校园');
    expect(buildClassifyTagSeoDescription([]).length).toBeGreaterThan(0);
  });
});
