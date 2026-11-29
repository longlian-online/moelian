// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';

import { findNovelImage, parseNovelHtml } from '~/utils/upload/novel';

describe('小说导入正文索引', () => {
  it('保留段落和插图顺序，解码实体但不执行 HTML', () => {
    expect(
      parseNovelHtml(
        '<p>第一段 &amp; &lt;文字&gt;</p><p>插图前<img src="placeholder_1"/>插图后</p><p>第二段</p>',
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
