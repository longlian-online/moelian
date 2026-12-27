import { describe, expect, it } from 'vitest';

import { ROBOTS_DISALLOWED_PATHS } from '#shared/seo/indexability';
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
  });
});

describe('SEO 标题与简介纯函数', () => {
  it('formatPageTitle、formatWorkTitle 与 formatClassifyTagTitle 统一站名后缀与可选 STAFF', () => {
    expect(formatPageTitle('')).toBe('moelian');
    expect(formatPageTitle('moelian')).toBe('moelian');
    expect(formatPageTitle('漫画列表')).toBe('漫画列表 - moelian');
    expect(formatPageTitle('漫画列表 - moelian')).toBe('漫画列表 - moelian');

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

  it('列表与分类页提供贴合品牌定位的中文摘要，并动态带出真实分类与代表作', () => {
    const mangaDesc = buildListSeoDescription('manga');
    expect(mangaDesc).toContain('百合漫画与小说');
    expect(mangaDesc).toContain('研究一辈子女女关系');
    expect(mangaDesc).toContain('零广告');

    const novelDesc = buildListSeoDescription('novel');
    expect(novelDesc).toContain('百合小说');
    expect(novelDesc).toContain('零广告');

    expect(buildClassifyOverviewSeoDescription()).toBe(
      'moelian 作品分类总览，按题材标签浏览全部百合漫画与小说，零广告在线发现合胃口的故事。',
    );
    expect(
      buildClassifyOverviewSeoDescription(['校园', '日常', '恋爱', '奇幻', '校园', '科幻']),
    ).toBe(
      'moelian 作品分类总览，涵盖校园、日常、恋爱、奇幻等题材标签，零广告在线浏览全部百合漫画与小说。',
    );

    expect(
      buildClassifyTagSeoDescription(['校园'], 18, ['终将成为你', '安达与岛村', '柑橘味香气']),
    ).toBe(
      'moelian「校园」分类共收录 18 部百合漫画与小说，包含《终将成为你》《安达与岛村》等，零广告在线阅读。',
    );
    expect(buildClassifyTagSeoDescription(['校园'], 1, ['终将成为你'])).toBe(
      'moelian「校园」分类共收录 1 部百合漫画与小说，包含《终将成为你》，零广告在线阅读。',
    );
    expect(buildClassifyTagSeoDescription(['校园'], 12)).toBe(
      'moelian「校园」分类共收录 12 部百合漫画与小说，零广告在线阅读。',
    );
    expect(buildClassifyTagSeoDescription(['校园'])).toBe(
      '在 moelian 浏览「校园」分类下的百合漫画与小说，零广告在线阅读。',
    );
    expect(buildClassifyTagSeoDescription([])).toBe(
      '在 moelian 按题材与类型筛选浏览全部百合漫画与小说，零广告在线阅读。',
    );
  });
});
