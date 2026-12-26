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

  it('buildWorkSeoDescription 按固定顺序拼接、自动省略缺项且绝不泄露结局标签', () => {
    const full = buildWorkSeoDescription({
      title: '终将成为你',
      author: '仲谷鳰',
      group: '百合会汉化组',
      contentType: ContentType.Manga,
      lengthType: LengthType.Long,
      serialStatus: SerialStatus.Completed,
      description: '不明白喜欢的心情，却被你温柔牵引。',
      tags: [
        { name: '校园', kind: TagKind.Genre },
        { name: '恋爱', kind: TagKind.Genre },
        { name: 'HE', kind: TagKind.Ending },
      ],
      publishedChapterCount: 45,
    });
    expect(full).toBe(
      '终将成为你，作者：仲谷鳰，百合会汉化组，标签：校园、恋爱。共45话，已完结，长篇漫画。不明白喜欢的心情，却被你温柔牵引。',
    );
    expect(full).not.toContain('HE');

    const minimal = buildWorkSeoDescription({
      title: '夏夜短笺',
      author: '作者乙',
      group: null,
      contentType: ContentType.Novel,
      lengthType: LengthType.Short,
      serialStatus: SerialStatus.Serializing,
      description: '   ',
      tags: [{ name: 'OE', kind: TagKind.Ending }],
      publishedChapterCount: 0,
    });
    expect(minimal).toBe('夏夜短笺，作者：作者乙。连载中，短篇小说。');
    expect(minimal).not.toContain('OE');
    expect(minimal).not.toContain('标签：');
  });

  it('buildWorkOgDescription 优先展示简介正文，无简介时输出紧凑非标题元信息且不泄露结局标签', () => {
    expect(
      buildWorkOgDescription({
        title: '终将成为你',
        author: '仲谷鳰',
        group: '星尘汉化组',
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
      title: '终将成为你',
      author: '仲谷鳰',
      group: null,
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
    expect(fallback).toBe('共45话，已完结，长篇漫画，标签：校园。');
    expect(fallback).not.toContain('终将成为你');
    expect(fallback).not.toContain('HE');
  });

  it('truncateSeoDescription 按字素簇安全截断不劈裂多字节字符与复合表情', () => {
    expect(truncateSeoDescription('短文本', 10)).toBe('短文本');
    const withEmoji = '🌸🌸🌸🌸🌸🌸🌸🌸';
    expect(truncateSeoDescription(withEmoji, 5)).toBe('🌸🌸🌸🌸…');
    expect(truncateSeoDescription('👩‍❤️‍👩👩‍❤️‍👩👩‍❤️‍👩', 2)).toBe('👩‍❤️‍👩…');
    expect(truncateSeoDescription('前缀内容，后续更多', 6)).toBe('前缀内容…');
  });

  it('列表与分类页提供独立简介文案', () => {
    expect(buildListSeoDescription('manga')).toContain('百合漫画');
    expect(buildListSeoDescription('novel')).toContain('百合小说');
    expect(buildClassifyOverviewSeoDescription()).toContain('分类标签');
    expect(buildClassifyTagSeoDescription(['校园'], 12)).toContain('校园');
    expect(buildClassifyTagSeoDescription(['校园'], 12)).toContain('12 部作品');
    expect(buildClassifyTagSeoDescription([])).toContain('全部百合漫画与百合小说');
  });
});
