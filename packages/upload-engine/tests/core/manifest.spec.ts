import { describe, expect, it } from 'vitest';

import { countNovelWords, NOVEL_INDEX_MAX_BYTES } from '@moelian/contracts/common';

import {
  parseAndValidateNovelIndex,
  utf8ByteLength,
  validateNovelIndexBlocks,
} from '../../src/core/manifest.ts';

describe('manifest', () => {
  it('utf8ByteLength 精确计算 ASCII、多字节中文与 4 字节代理对 Emoji 长度', () => {
    expect(utf8ByteLength('')).toBe(0);
    expect(utf8ByteLength('abc123')).toBe(6);
    expect(utf8ByteLength('é')).toBe(2);
    expect(utf8ByteLength('中文测试')).toBe(12);
    expect(utf8ByteLength('Hi 🌸 12')).toBe(10);
    expect(utf8ByteLength('\uD800')).toBe(3);
  });

  it('parseAndValidateNovelIndex 与 validateNovelIndexBlocks 校验 JSON、Schema、字节上限、插图闭合与字数', () => {
    const blocks = [
      { type: 'text', content: '  第一段\t文字\n  ' },
      { type: 'img', url: 'placeholder_1', width: 1080, height: 1520 },
      { type: 'text', content: 'Hi 🌸 12' },
      { type: 'img', url: 'placeholder_1' },
    ] as const;

    const valid = parseAndValidateNovelIndex(JSON.stringify(blocks), new Set(['placeholder_1']));
    expect(valid).toEqual({
      valid: true,
      blocks: [...blocks],
      wordCount: countNovelWords(blocks),
      byteLength: utf8ByteLength(JSON.stringify(blocks)),
      referencedImageStems: ['placeholder_1'],
    });
    expect(countNovelWords(blocks)).toBe(10);

    expect(
      validateNovelIndexBlocks(
        [{ type: 'img', url: 'placeholder_1', width: 1080 }],
        new Set(['placeholder_1']),
      ),
    ).toEqual({
      valid: false,
      code: 'INVALID_SCHEMA',
      message: '小说索引格式错误',
    });

    expect(
      validateNovelIndexBlocks(
        [{ type: 'img', url: 'placeholder_1', width: 16_384, height: 1000 }],
        new Set(['placeholder_1']),
      ),
    ).toEqual({
      valid: false,
      code: 'INVALID_SCHEMA',
      message: '小说索引格式错误',
    });

    const invalidJson = parseAndValidateNovelIndex('{bad json', new Set());
    expect(invalidJson).toEqual({
      valid: false,
      code: 'INVALID_JSON',
      message: '小说索引格式错误',
    });

    const invalidSchema = validateNovelIndexBlocks([], new Set());
    expect(invalidSchema).toEqual({
      valid: false,
      code: 'INVALID_SCHEMA',
      message: '小说索引格式错误',
    });

    const missingRef = validateNovelIndexBlocks(
      [
        { type: 'text', content: '正文' },
        { type: 'img', url: 'placeholder_2' },
        { type: 'img', url: 'placeholder_1' },
        { type: 'img', url: 'placeholder_2' },
      ],
      new Set(['placeholder_1']),
    );
    expect(missingRef).toEqual({
      valid: false,
      code: 'MISSING_IMAGE_REF',
      message: '小说索引引用了不存在的插图',
      missingImageStems: ['placeholder_2'],
    });

    const oversizedRaw = 'a'.repeat(NOVEL_INDEX_MAX_BYTES + 1);
    expect(parseAndValidateNovelIndex(oversizedRaw, new Set())).toEqual({
      valid: false,
      code: 'INDEX_TOO_LARGE',
      message: '小说索引不能超过10MB',
    });

    const oversizedBlocks = Array.from({ length: 6 }, () => ({
      type: 'text',
      content: 'a'.repeat(1_800_000),
    }));
    expect(validateNovelIndexBlocks(oversizedBlocks, new Set())).toEqual({
      valid: false,
      code: 'INDEX_TOO_LARGE',
      message: '小说索引不能超过10MB',
    });
  });
});
