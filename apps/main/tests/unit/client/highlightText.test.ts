// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h } from 'vue';

import { analyzeWorkSearchMatch } from '@moelian/contracts/common';
import HighlightText from '~/components/common/HighlightText.vue';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('HighlightText 组件安全渲染', () => {
  it('保持拼接原文完整、精确高亮命中片段并安全转义 HTML 特殊字符', () => {
    const rawTitle = '<script>alert("恋人")</script> & 恋人，不行不行！';
    const match = analyzeWorkSearchMatch({ title: rawTitle, author: '作者' }, '恋人不行');

    const host = document.createElement('div');
    document.body.append(host);
    const app = createApp({
      render: () => h(HighlightText, { segments: match.title }),
    });
    app.mount(host);

    expect(host.textContent).toBe(rawTitle);
    expect(host.querySelector('script')).toBeNull();
    const marks = Array.from(
      host.querySelectorAll('mark.moelian-search-mark'),
      (node) => node.textContent,
    );
    expect(marks).toEqual(['恋人', '不行']);

    app.unmount();
  });

  it('无高亮片段时仅输出纯文本且不渲染 mark 节点', () => {
    const match = analyzeWorkSearchMatch({ title: '雪国铁道旅人', author: '作者' }, '');

    const host = document.createElement('div');
    document.body.append(host);
    const app = createApp({
      render: () => h(HighlightText, { segments: match.title }),
    });
    app.mount(host);

    expect(host.textContent).toBe('雪国铁道旅人');
    expect(host.querySelectorAll('mark')).toHaveLength(0);

    app.unmount();
  });
});
