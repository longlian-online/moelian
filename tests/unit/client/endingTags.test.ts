import { describe, expect, it } from 'vitest';
import { filterEndingTags, isEndingTag } from '~/utils/endingTags';

describe('结局标签过滤', () => {
    it('开启时保留全部标签', () => {
        expect(filterEndingTags(['校园', 'HE', 'BE'], true)).toEqual([
            '校园',
            'HE',
            'BE',
        ]);
    });

    it('关闭时移除 HE / BE，其余不变', () => {
        expect(filterEndingTags(['校园', 'BE', 'HE', '治愈'], false)).toEqual([
                '校园',
                '治愈',
        ]);
    });

    it('忽略大小写与首尾空白', () => {
        expect(isEndingTag(' he ')).toBe(true);
        expect(isEndingTag('be')).toBe(true);
    });

    it('不误伤包含子串的普通标签', () => {
        expect(isEndingTag('Theme')).toBe(false);
        expect(isEndingTag('百合')).toBe(false);
    });

    it('不修改原数组', () => {
        const tags = ['校园', 'HE'];
        filterEndingTags(tags, false);
        expect(tags).toEqual(['校园', 'HE']);
    });
});