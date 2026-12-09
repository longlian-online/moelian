import { describe, expect, it } from 'vitest';

import { TagKind } from '@moelian/contracts/common';
import type { WorkTagBadge } from '@moelian/contracts/common';
import { filterEndingTags, isEndingTag } from '~/utils/endingTags';

const genre = (id: number, name: string): WorkTagBadge => ({ id, name, kind: TagKind.Genre });
const ending = (id: number, name: string): WorkTagBadge => ({ id, name, kind: TagKind.Ending });

describe('结局标签过滤', () => {
  it('开启时保留全部标签', () => {
    const tags = [genre(1, '校园'), ending(2, 'HE'), ending(3, 'OE')];
    expect(filterEndingTags(tags, true)).toEqual(tags);
  });

  it('关闭时按 kind === Ending 过滤任意结局标签（含新增 OE）', () => {
    const school = genre(1, '校园');
    const heal = genre(4, '治愈');
    const tags = [school, ending(2, 'BE'), ending(3, 'HE'), ending(5, 'OE'), heal];
    expect(filterEndingTags(tags, false)).toEqual([school, heal]);
  });

  it('按标签分类枚举判断而非硬编码名称', () => {
    expect(isEndingTag({ kind: TagKind.Ending })).toBe(true);
    expect(isEndingTag({ kind: TagKind.Genre })).toBe(false);
  });

  it('不修改原数组', () => {
    const tags = [genre(1, '校园'), ending(2, 'HE')];
    const snapshot = [...tags];
    filterEndingTags(tags, false);
    expect(tags).toEqual(snapshot);
  });
});
