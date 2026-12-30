// cspell:ignore Анна анна αβγcafé สวัสดี مرحبا สวัสดีمرحبا
import { describe, expect, it } from 'vitest';

import {
  analyzeWorkSearchMatch,
  analyzeWorkSearchMatchWithParsed,
  buildWorkSearchCompactFields,
  compactSearchText,
  parseWorkSearchQuery,
} from '../src/common';
import { T2S_CHAR_MAP_SOURCE, T2S_CHAR_MAP_TARGET } from '../src/common/search-char-map.ts';

const formatSegments = (segments: Array<{ text: string; highlighted: boolean }>): string =>
  segments.map((seg) => (seg.highlighted ? `[${seg.text}]` : seg.text)).join('');

const toCodePoints = (value: string): Array<string> => {
  const chars: Array<string> = [];
  for (const ch of value) {
    chars.push(ch);
  }
  return chars;
};

describe('T2S char map & compactSearchText', () => {
  it('繁转简映射表按码位严格等长且无重复源字符', () => {
    const sources = toCodePoints(T2S_CHAR_MAP_SOURCE);
    const targets = toCodePoints(T2S_CHAR_MAP_TARGET);
    expect(sources.length).toBe(targets.length);
    expect(new Set(sources).size).toBe(sources.length);
  });

  it('统一完成 NFKC、小写、繁转简、零宽剥离与标点清洗，同时保留多语种文字与扩展汉字', () => {
    expect(compactSearchText('我怎麼可能成為你的戀人，不行不行！（※不是不可能！？）')).toBe(
      '我怎么可能成为你的恋人不行不行不是不可能',
    );
    expect(compactSearchText('銀色的結晶 ＡＢＣ123 CAFÉ')).toBe('银色的结晶abc123café');
    expect(compactSearchText('ΟΣ物語')).toBe('οσ物语');
    expect(compactSearchText('ΟΣ')).toBe('οσ');
    expect(compactSearchText('ος')).toBe('οσ');
    expect(compactSearchText('ΟΣΑ')).toBe('οσα');
    expect(compactSearchText('か\u3099 コーヒー 々 αβγ ㍿ ♥★☆♪・～')).toBe(
      'がコーヒー々αβγ株式会社',
    );
    expect(compactSearchText('恋人Анна')).toBe('恋人анна');
    expect(compactSearchText('สวัสดี مرحبا 𠮷野家')).toBe('สวัสดีمرحبا𠮷野家');
    expect(compactSearchText('\u200b\u2060\ufeff恋人\u200b不行')).toBe('恋人不行');
    expect(compactSearchText('※')).toBe('');
    expect(compactSearchText('   ')).toBe('');
    expect(
      buildWorkSearchCompactFields({
        title: '銀色的結晶！',
        author: 'Alice',
        group: '百合漢化組',
      }),
    ).toEqual({
      search_title_compact: '银色的结晶',
      search_author_compact: 'alice',
      search_group_compact: '百合汉化组',
    });
    expect(buildWorkSearchCompactFields({ title: '初恋', author: '作者', group: null })).toEqual({
      search_title_compact: '初恋',
      search_author_compact: '作者',
      search_group_compact: '',
    });
  });
});

describe('parseWorkSearchQuery', () => {
  it('准确区分四态路由并分离 fullTerms、partialTerms、T5-B 与 T6 资格', () => {
    expect(parseWorkSearchQuery('   ').mode).toBe('empty');
    expect(parseWorkSearchQuery('\u200b\u2060\ufeff').mode).toBe('empty');
    expect(parseWorkSearchQuery('\u200b恋人不行')).toMatchObject({
      mode: 'full',
      compactQuery: '恋人不行',
      trailingOmissionTerm: '恋人',
    });
    expect(parseWorkSearchQuery('※！？')).toMatchObject({
      mode: 'symbol_only',
      symbolQuery: '※！？',
      compactQuery: '',
      compactLength: 0,
    });
    expect(parseWorkSearchQuery('恋')).toMatchObject({
      mode: 'single_char',
      compactQuery: '恋',
      compactLength: 1,
      fullTerms: ['恋'],
      canRelaxPartial: false,
    });

    expect(parseWorkSearchQuery('恋人不行可以')).toMatchObject({
      mode: 'full',
      compactQuery: '恋人不行可以',
      compactLength: 6,
      fullTerms: ['恋人', '不行', '可以'],
      partialTerms: ['恋人', '不行', '可以'],
      canRelaxPartial: true,
      trailingOmissionTerm: null,
      abbreviationChars: null,
    });

    expect(parseWorkSearchQuery('恋人不行')).toMatchObject({
      mode: 'full',
      fullTerms: ['恋人', '不行'],
      canRelaxPartial: false,
      trailingOmissionTerm: '恋人',
      abbreviationChars: null,
    });

    // 无空格但含标点仍按分片分词：恋人，不行 保留 T5-B，恋人不行，可以 保留 T5-A，Alice/Bob 保留双词；符号旁带空格的单段输入同样保留分词
    expect(parseWorkSearchQuery('恋人，不行')).toMatchObject({
      mode: 'full',
      fullTerms: ['恋人', '不行'],
      canRelaxPartial: false,
      trailingOmissionTerm: '恋人',
      abbreviationChars: null,
    });

    expect(parseWorkSearchQuery('《 恋人不行 ！》')).toMatchObject({
      mode: 'full',
      fullTerms: ['恋人', '不行'],
      trailingOmissionTerm: '恋人',
      abbreviationChars: null,
    });

    expect(parseWorkSearchQuery('恋人不行，可以')).toMatchObject({
      mode: 'full',
      fullTerms: ['恋人', '不行', '可以'],
      partialTerms: ['恋人', '不行', '可以'],
      canRelaxPartial: true,
      trailingOmissionTerm: null,
    });

    expect(parseWorkSearchQuery('Alice/Bob')).toMatchObject({
      mode: 'full',
      fullTerms: ['alice', 'bob'],
      trailingOmissionTerm: null,
    });

    expect(parseWorkSearchQuery('恋人 不行')).toMatchObject({
      mode: 'full',
      fullTerms: ['恋人', '不行'],
      trailingOmissionTerm: null,
      abbreviationChars: null,
    });

    expect(parseWorkSearchQuery('恋人 百合汉化组')).toMatchObject({
      mode: 'full',
      fullTerms: ['恋人', '百合汉化组'],
      partialTerms: ['恋人', '百合汉化组'],
      trailingOmissionTerm: null,
    });

    expect(parseWorkSearchQuery('雪铁')).toMatchObject({
      mode: 'full',
      compactQuery: '雪铁',
      compactLength: 2,
      trailingOmissionTerm: null,
      abbreviationChars: ['雪', '铁'],
    });

    expect(parseWorkSearchQuery('雪 铁')).toMatchObject({
      mode: 'full',
      fullTerms: ['雪', '铁'],
      trailingOmissionTerm: null,
      abbreviationChars: null,
    });

    expect(parseWorkSearchQuery('恋a')).toMatchObject({
      mode: 'full',
      fullTerms: ['恋', 'a'],
      partialTerms: [],
      canRelaxPartial: false,
      trailingOmissionTerm: null,
      abbreviationChars: null,
    });

    expect(parseWorkSearchQuery('a子')).toMatchObject({
      mode: 'full',
      fullTerms: ['a', '子'],
      partialTerms: [],
      canRelaxPartial: false,
      trailingOmissionTerm: null,
      abbreviationChars: null,
    });

    expect(parseWorkSearchQuery('恋人みかみてれん')).toMatchObject({
      mode: 'full',
      fullTerms: ['恋人', 'みか', 'みて', 'れん'],
      trailingOmissionTerm: null,
      abbreviationChars: null,
    });

    // 超过 12 个独立词元时跳过多词展开，仅保留 T1–T3 连续匹配
    expect(parseWorkSearchQuery('a b c d e f g h i j k l m n')).toMatchObject({
      mode: 'full',
      compactQuery: 'abcdefghijklmn',
      fullTerms: [],
      partialTerms: [],
      canRelaxPartial: false,
      trailingOmissionTerm: null,
      abbreviationChars: null,
    });
  });

  it('明确处理重复词与包含关系词元，严格维持 T5-A 双词门槛且阻止显式空格/重复词误触发 T5-B', () => {
    const repeated = parseWorkSearchQuery('恋人 恋人');
    expect(repeated.compactQuery).toBe('恋人恋人');
    expect(repeated.fullTerms).toEqual(['恋人']);
    expect(repeated.partialTerms).toEqual(['恋人']);
    expect(repeated.canRelaxPartial).toBe(false);
    expect(repeated.trailingOmissionTerm).toBeNull();

    const contiguousRepeated = parseWorkSearchQuery('恋人恋人');
    expect(contiguousRepeated.fullTerms).toEqual(['恋人']);
    expect(contiguousRepeated.trailingOmissionTerm).toBeNull();

    const spaceSeparated = parseWorkSearchQuery('恋人 汉化组');
    expect(spaceSeparated.trailingOmissionTerm).toBeNull();

    const subsumed = parseWorkSearchQuery('恋人 恋人关系 奇幻冒险');
    expect(subsumed.fullTerms).toEqual(['恋人', '恋人关系', '奇幻冒险']);
    expect(subsumed.partialTerms).toEqual(['恋人关系', '奇幻冒险']);
    expect(subsumed.canRelaxPartial).toBe(true);
    expect(subsumed.trailingOmissionTerm).toBeNull();
  });
});

describe('analyzeWorkSearchMatch', () => {
  const NO_MATCH = { title: 0, author: 0, group: 0 };
  const sampleWork = {
    title: '我怎么可能成为你的恋人，不行不行！（※不是不可能！？）',
    author: 'みかみてれん',
    group: '百合汉化组',
  };

  it('T3 连续命中优先：搜 戀人不行 仅亮第一个连续匹配区间，不误亮第二个 不行', () => {
    const match = analyzeWorkSearchMatch(sampleWork, '戀人不行');
    expect(match.fieldTiers).toEqual({ title: 6, author: 0, group: 0 });
    expect(formatSegments(match.title)).toBe(
      '我怎么可能成为你的[恋人]，[不行]不行！（※不是不可能！？）',
    );
    expect(formatSegments(match.author)).toBe('みかみてれん');
    expect(formatSegments(match.group)).toBe('百合汉化组');
  });

  it('T4 无序全词命中：搜 不行恋人 时两个 不行 与 恋人 均高亮', () => {
    const match = analyzeWorkSearchMatch(sampleWork, '不行恋人');
    expect(match.fieldTiers).toEqual({ title: 5, author: 0, group: 0 });
    expect(formatSegments(match.title)).toBe(
      '我怎么可能成为你的[恋人]，[不行不行]！（※不是不可能！？）',
    );
  });

  it('T5-A 双词门槛：搜 恋人不行可以 仅亮标题，不误亮无关汉化组', () => {
    const match = analyzeWorkSearchMatch(
      {
        title: '我怎么可能成为你的恋人，不行不行',
        author: '作者',
        group: '行可工作室',
      },
      '恋人不行可以',
    );
    expect(match.fieldTiers).toEqual({ title: 3, author: 0, group: 0 });
    expect(formatSegments(match.title)).toBe('我怎么可能成为你的[恋人]，[不行不行]');
    expect(formatSegments(match.group)).toBe('行可工作室');
  });

  it('T5-B 末词省略：仅标题以首词结尾时命中，排除非结尾、末词匹配、作者/汉化组及显式空格分词', () => {
    const shortTitle = analyzeWorkSearchMatch(
      { title: '我怎么可能成为你的恋人', author: 'みかみてれん', group: '百合汉化组' },
      '恋人不行',
    );
    expect(shortTitle.fieldTiers).toEqual({ title: 2, author: 0, group: 0 });
    expect(formatSegments(shortTitle.title)).toBe('我怎么可能成为你的[恋人]');

    const withPunctuation = analyzeWorkSearchMatch(
      { title: '我怎么可能成为你的恋人！', author: '作者' },
      '戀人不行',
    );
    expect(withPunctuation.fieldTiers).toEqual({ title: 2, author: 0, group: 0 });
    expect(formatSegments(withPunctuation.title)).toBe('我怎么可能成为你的[恋人]！');

    expect(
      analyzeWorkSearchMatch({ title: '不行啊学姐', author: '作者' }, '恋人不行').fieldTiers,
    ).toEqual(NO_MATCH);
    expect(
      analyzeWorkSearchMatch({ title: '恋人关系', author: '作者' }, '恋人不行').fieldTiers,
    ).toEqual(NO_MATCH);
    expect(
      analyzeWorkSearchMatch(
        { title: '无关标题', author: '我的恋人', group: '你的恋人' },
        '恋人不行',
      ).fieldTiers,
    ).toEqual(NO_MATCH);
    expect(
      analyzeWorkSearchMatch({ title: '我怎么可能成为你的恋人', author: '作者' }, '恋人 不行')
        .fieldTiers,
    ).toEqual(NO_MATCH);
  });

  it('T6 双字受限缩写：仅标题首字一致且后续有序出现次字时命中，只高亮首字与首次出现的次字', () => {
    const abbrev = analyzeWorkSearchMatch(
      { title: '雪国铁道旅人', author: '作者', group: '雪国铁道组' },
      '雪铁',
    );
    expect(abbrev.fieldTiers).toEqual({ title: 1, author: 0, group: 0 });
    expect(formatSegments(abbrev.title)).toBe('[雪]国[铁]道旅人');
    expect(formatSegments(abbrev.group)).toBe('雪国铁道组');

    const teaParty = analyzeWorkSearchMatch({ title: '冬日茶话会之再会', author: '周南' }, '冬会');
    expect(teaParty.fieldTiers).toEqual({ title: 1, author: 0, group: 0 });
    expect(formatSegments(teaParty.title)).toBe('[冬]日茶话[会]之再会');

    const farSnow = analyzeWorkSearchMatch({ title: '雪山深处的铁道', author: '作者' }, '雪铁');
    expect(farSnow.fieldTiers).toEqual({ title: 1, author: 0, group: 0 });
    expect(formatSegments(farSnow.title)).toBe('[雪]山深处的[铁]道');

    expect(
      analyzeWorkSearchMatch({ title: '铁道上的雪', author: '作者' }, '雪铁').fieldTiers,
    ).toEqual(NO_MATCH);
    expect(
      analyzeWorkSearchMatch({ title: '我的恋与人', author: '作者' }, '恋人').fieldTiers,
    ).toEqual(NO_MATCH);
  });

  it('按字段匹配等级输出 fieldTiers，弱匹配作者不会压过连续命中的汉化组', () => {
    const match = analyzeWorkSearchMatch(
      {
        title: '星海',
        author: '恋人不行作者',
        group: '恋人不行可以汉化组',
      },
      '恋人不行可以',
    );
    expect(match.fieldTiers).toEqual({ title: 0, author: 3, group: 7 });
    expect(match.fieldTiers.group).toBeGreaterThan(match.fieldTiers.author);

    const parsed = parseWorkSearchQuery('恋人不行可以');
    expect(
      analyzeWorkSearchMatchWithParsed(
        { title: '星海', author: '恋人不行作者', group: '恋人不行可以汉化组' },
        parsed,
      ),
    ).toEqual(match);
  });

  it('T4b 跨字段全词命中：支持单字跨字段与无空格中/日混排双字段高亮', () => {
    const withSingle = analyzeWorkSearchMatch(sampleWork, '恋人 百');
    expect(withSingle.fieldTiers).toEqual({ title: 4, author: 0, group: 4 });
    expect(formatSegments(withSingle.title)).toBe(
      '我怎么可能成为你的[恋人]，不行不行！（※不是不可能！？）',
    );
    expect(formatSegments(withSingle.group)).toBe('[百]合汉化组');

    const mixedNoSpace = analyzeWorkSearchMatch(sampleWork, '恋人みかみてれん');
    expect(mixedNoSpace.fieldTiers).toEqual({ title: 4, author: 4, group: 0 });
    expect(formatSegments(mixedNoSpace.title)).toBe(
      '我怎么可能成为你的[恋人]，不行不行！（※不是不可能！？）',
    );
    expect(formatSegments(mixedNoSpace.author)).toBe('[みかみてれん]');

    const singlePair1 = analyzeWorkSearchMatch({ title: '初恋', author: 'Alice' }, '恋a');
    expect(singlePair1.fieldTiers).toEqual({ title: 4, author: 4, group: 0 });
    expect(formatSegments(singlePair1.title)).toBe('初[恋]');
    expect(formatSegments(singlePair1.author)).toBe('[A]lice');

    const singlePair2 = analyzeWorkSearchMatch({ title: '花子', author: 'Alice' }, 'a子');
    expect(singlePair2.fieldTiers).toEqual({ title: 4, author: 4, group: 0 });
    expect(formatSegments(singlePair2.title)).toBe('花[子]');
    expect(formatSegments(singlePair2.author)).toBe('[A]lice');

    const nonMatch = analyzeWorkSearchMatch({ title: '花开', author: 'Alice' }, 'a子');
    expect(nonMatch.fieldTiers).toEqual(NO_MATCH);
  });

  it('支持 NFD 分离浊音、希腊字母词尾 Σ/ς 折合与纯符号高亮无撕裂', () => {
    const nfd = analyzeWorkSearchMatch({ title: 'か\u3099んばれ', author: '测试' }, 'がん');
    expect(nfd.fieldTiers).toEqual({ title: 7, author: 0, group: 0 });
    expect(formatSegments(nfd.title)).toBe('[か\u3099ん]ばれ');

    const greekUpper = analyzeWorkSearchMatch({ title: 'ΟΣ物語', author: '测试' }, 'ΟΣ');
    expect(greekUpper.fieldTiers).toEqual({ title: 7, author: 0, group: 0 });
    expect(formatSegments(greekUpper.title)).toBe('[ΟΣ]物語');

    const greekLower = analyzeWorkSearchMatch({ title: 'ΟΣ物語', author: '测试' }, 'ος');
    expect(greekLower.fieldTiers).toEqual({ title: 7, author: 0, group: 0 });
    expect(formatSegments(greekLower.title)).toBe('[ΟΣ]物語');

    const greekPrefix = analyzeWorkSearchMatch({ title: 'ΟΣΑ', author: '测试' }, 'ΟΣ');
    expect(greekPrefix.fieldTiers).toEqual({ title: 7, author: 0, group: 0 });
    expect(formatSegments(greekPrefix.title)).toBe('[ΟΣ]Α');

    const symbol = analyzeWorkSearchMatch(sampleWork, '※');
    expect(symbol.fieldTiers).toEqual({ title: 6, author: 0, group: 0 });
    expect(formatSegments(symbol.title)).toBe(
      '我怎么可能成为你的恋人，不行不行！（[※]不是不可能！？）',
    );
  });
});
