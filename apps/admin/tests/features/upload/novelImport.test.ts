import { describe, expect, it } from 'vitest';

import {
  findNovelImage,
  parseNovelHtml,
  parseValidatedNovelIndex,
} from '@/features/upload/kernel/novel';
import { countNovelWords } from '@moelian/contracts/common';

describe('小说导入正文索引', () => {
  it('保留段落和插图顺序，解码实体并剔除危险标签但不执行 HTML', () => {
    expect(
      parseNovelHtml(
        '<script>alert(1)</script><p>第一段 &amp; &lt;文字&gt;</p><p>插图前<img src="placeholder_1"/>插图后</p><p>第二段</p>',
        new Set(['placeholder_1']),
      ),
    ).toEqual([
      { type: 'text', content: '第一段 & <文字>' },
      { type: 'text', content: '插图前' },
      { type: 'img', url: 'placeholder_1' },
      { type: 'text', content: '插图后' },
      { type: 'text', content: '第二段' },
    ]);
  });

  it('拒绝未提取的图片引用和空文档', () => {
    expect(() =>
      parseNovelHtml('<p><img src="https://outside.example/image"/></p>', new Set()),
    ).toThrow('插图');
    expect(() => parseNovelHtml('<p> </p>', new Set())).toThrow('为空');
  });

  it('parseValidatedNovelIndex 复用契约 Schema 与 Unicode 字数统计', () => {
    const parsed = parseValidatedNovelIndex(
      '<p>你好 世界 🌸</p><p><img src="placeholder_1"/></p><p>第二段\n换 行</p>',
      new Set(['placeholder_1']),
    );
    expect(parsed.blocks).toEqual([
      { type: 'text', content: '你好 世界 🌸' },
      { type: 'img', url: 'placeholder_1' },
      { type: 'text', content: '第二段\n换 行' },
    ]);
    expect(parsed.wordCount).toBe(10);
    expect(parsed.wordCount).toBe(countNovelWords(parsed.blocks));
  });
});

it('正文预览按不带扩展名的占位符找到插图，避免匹配相似前缀', () => {
  const files = [
    { sourceName: 'index.json' },
    { sourceName: 'placeholder_10.jpg' },
    { sourceName: 'placeholder_1.png' },
  ];
  expect(findNovelImage(files, 'placeholder_1')).toBe(files[2]);
  expect(findNovelImage(files, 'placeholder_2')).toBeUndefined();
});
