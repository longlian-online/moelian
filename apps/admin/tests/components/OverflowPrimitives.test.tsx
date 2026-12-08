import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { OverflowBadgeList } from '@/components/OverflowBadgeList';
import { TruncatedText } from '@/components/TruncatedText';

afterEach(() => {
  cleanup();
});

describe('TruncatedText & OverflowBadgeList', () => {
  it('TruncatedText 未溢出时不弹 Tooltip，发生水平溢出时弹出标准 Tooltip', async () => {
    const { container } = render(
      <div>
        <TruncatedText text="短标题" />
        <TruncatedText text="这是一段非常非常长一定会被截断的作品标题内容" />
      </div>,
    );

    const triggers = container.querySelectorAll<HTMLElement>('[data-slot="tooltip-trigger"]');
    const shortTrigger = triggers[0];
    const longTrigger = triggers[1];
    expect(shortTrigger).toBeTruthy();
    expect(longTrigger).toBeTruthy();

    const shortSpan = shortTrigger?.firstElementChild;
    const longSpan = longTrigger?.firstElementChild;
    if (shortSpan instanceof HTMLElement) {
      Object.defineProperty(shortSpan, 'clientWidth', { configurable: true, value: 120 });
      Object.defineProperty(shortSpan, 'scrollWidth', { configurable: true, value: 48 });
    }
    if (longSpan instanceof HTMLElement) {
      Object.defineProperty(longSpan, 'clientWidth', { configurable: true, value: 120 });
      Object.defineProperty(longSpan, 'scrollWidth', { configurable: true, value: 260 });
    }

    if (shortTrigger !== undefined) {
      fireEvent.pointerMove(document.body, { pointerType: 'mouse' });
      fireEvent.pointerEnter(shortTrigger, { pointerType: 'mouse' });
    }
    await new Promise((resolve) => setTimeout(resolve, 240));
    expect(screen.queryByRole('tooltip')).toBeNull();

    if (longTrigger !== undefined) {
      fireEvent.pointerEnter(longTrigger, { pointerType: 'mouse' });
    }
    await waitFor(() => {
      expect(screen.getByRole('tooltip').textContent).toContain(
        '这是一段非常非常长一定会被截断的作品标题内容',
      );
    });
  });

  it('OverflowBadgeList 单行渲染前 N 枚徽章，超出部分收纳至 +M 的标准 Tooltip', async () => {
    render(
      <OverflowBadgeList
        items={[
          { id: 1, label: 'HE', tone: 'accent' },
          { id: 2, label: '校园' },
          { id: 3, label: '治愈' },
          { id: 4, label: '慢热' },
        ]}
        maxVisible={2}
      />,
    );

    expect(screen.getByText('HE')).toBeTruthy();
    expect(screen.getByText('校园')).toBeTruthy();
    expect(screen.queryByText('治愈')).toBeNull();

    const overflowBadge = screen.getByText('+2');
    const trigger = overflowBadge.closest('[data-slot="tooltip-trigger"]');
    expect(trigger).not.toBeNull();
    if (trigger instanceof HTMLElement) {
      fireEvent.pointerMove(document.body, { pointerType: 'mouse' });
      fireEvent.pointerEnter(trigger, { pointerType: 'mouse' });
    }
    await waitFor(() => {
      expect(screen.getByRole('tooltip').textContent).toContain('治愈、慢热');
    });
  });

  it('OverflowBadgeList 空数组展示柔和空态文案', () => {
    render(<OverflowBadgeList emptyLabel="暂无标签" items={[]} />);
    expect(screen.getByText('暂无标签')).toBeTruthy();
  });
});
