import { OptimisticSortingPlugin } from '@dnd-kit/dom/sortable';
import { useDragDropManager } from '@dnd-kit/react';
import type { DragDropManager } from '@dnd-kit/react';
import { act, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { SortableProvider, useSortableItem } from '@/components/dnd/SortableProvider';
import type { SortableMoveIndices } from '@/components/dnd/SortableProvider';

interface DemoItem {
  id: string;
  label: string;
}

const getDemoId = (item: DemoItem): string => item.id;

const ManagerCapture = ({
  onCapture,
}: {
  onCapture: (manager: DragDropManager | null) => void;
}) => {
  onCapture(useDragDropManager());
  return null;
};

const DemoRow = ({
  item,
  index,
  disabled,
}: {
  item: DemoItem;
  index: number;
  disabled: boolean;
}) => {
  const { ref, handleRef, isDragSource } = useSortableItem({
    id: item.id,
    index,
    disabled,
  });

  return (
    <div
      ref={ref}
      data-drag-source={isDragSource ? 'true' : 'false'}
      data-item-id={item.id}
      data-testid={`demo-row-${item.id}`}
    >
      <button ref={handleRef} className="touch-none" type="button">
        {item.label}
      </button>
    </div>
  );
};

const DemoHarness = ({
  initialItems,
  disabled = false,
  onCommit,
  onCaptureManager,
}: {
  initialItems: Array<DemoItem>;
  disabled?: boolean;
  onCommit?: (nextItems: Array<DemoItem>, moved: SortableMoveIndices) => void;
  onCaptureManager: (manager: DragDropManager | null) => void;
}) => {
  const [items, setItems] = useState<Array<DemoItem>>(initialItems);

  return (
    <SortableProvider
      disabled={disabled}
      getItemId={getDemoId}
      items={items}
      renderOverlay={(item, index) => (
        <div data-testid="demo-overlay">
          overlay:{item.id}:{index}
        </div>
      )}
      onCommit={(nextItems, moved) => {
        setItems(nextItems);
        onCommit?.(nextItems, moved);
      }}
    >
      {({ items: displayItems }) => (
        <div data-testid="demo-list">
          <ManagerCapture onCapture={onCaptureManager} />
          {displayItems.map((item, index) => (
            <DemoRow key={item.id} disabled={disabled} index={index} item={item} />
          ))}
        </div>
      )}
    </SortableProvider>
  );
};

const INITIAL_ITEMS: Array<DemoItem> = [
  { id: 'a', label: '第一项' },
  { id: 'b', label: '第二项' },
  { id: 'c', label: '第三项' },
];

const readDomOrder = (container: HTMLElement): Array<string> =>
  Array.from(
    container.querySelectorAll<HTMLElement>('[data-item-id]'),
    (node) => node.dataset.itemId ?? '',
  );

const requireManager = (manager: DragDropManager | null): DragDropManager => {
  if (manager === null) {
    throw new Error('Expected DragDropManager to be captured');
  }
  return manager;
};

describe('SortableProvider', () => {
  it('彻底禁用 OptimisticSortingPlugin、保持单父容器 DOM 拓扑、渲染 DragOverlay 并按 React 受控提交', async () => {
    let manager: DragDropManager | null = null;
    const onCommit = vi.fn<(nextItems: Array<DemoItem>, moved: SortableMoveIndices) => void>();

    render(
      <DemoHarness
        initialItems={INITIAL_ITEMS}
        onCaptureManager={(instance) => {
          manager = instance;
        }}
        onCommit={onCommit}
      />,
    );

    expect(manager).not.toBeNull();
    const activeManager = requireManager(manager);
    const list = screen.getByTestId('demo-list');

    // 验证 OptimisticSortingPlugin 未被注册到任何全局或实体插件列表
    expect(activeManager.registry.plugins.get(OptimisticSortingPlugin)).toBeUndefined();

    await act(async () => {
      activeManager.actions.start({
        source: 'a',
        coordinates: { x: 10, y: 10 },
        event: new Event('pointerdown'),
      });
    });

    // DragOverlay 激活且原容器内不注入外部 placeholder 兄弟节点
    expect(screen.getByTestId('demo-overlay').textContent).toBe('overlay:a:0');
    expect(list.querySelector('[data-dnd-placeholder]')).toBeNull();

    let dropTargetPromise: Promise<boolean> | undefined;
    await act(async () => {
      dropTargetPromise = activeManager.actions.setDropTarget('c');
    });
    await dropTargetPromise;

    // React 实时更新预览顺序，且全部节点仍为同一 list 容器的直接子元素
    expect(readDomOrder(list)).toEqual(['b', 'c', 'a']);
    for (const id of ['a', 'b', 'c']) {
      expect(screen.getByTestId(`demo-row-${id}`).parentElement).toBe(list);
    }
    expect(screen.getByTestId('demo-overlay').textContent).toBe('overlay:a:2');
    expect(onCommit).not.toHaveBeenCalled();

    await act(async () => {
      activeManager.actions.stop({ event: new Event('pointerup'), canceled: false });
    });

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(
      [
        { id: 'b', label: '第二项' },
        { id: 'c', label: '第三项' },
        { id: 'a', label: '第一项' },
      ],
      { from: 0, to: 2 },
    );
    expect(readDomOrder(list)).toEqual(['b', 'c', 'a']);
    expect(list.querySelector('[data-dnd-placeholder]')).toBeNull();
  });

  it('拖拽取消（ESC / canceled=true）时由 React 回滚预览顺序且不触发 onCommit', async () => {
    let manager: DragDropManager | null = null;
    const onCommit = vi.fn<(nextItems: Array<DemoItem>, moved: SortableMoveIndices) => void>();

    render(
      <DemoHarness
        initialItems={INITIAL_ITEMS}
        onCaptureManager={(instance) => {
          manager = instance;
        }}
        onCommit={onCommit}
      />,
    );

    const activeManager = requireManager(manager);
    const list = screen.getByTestId('demo-list');

    await act(async () => {
      activeManager.actions.start({
        source: 'c',
        coordinates: { x: 10, y: 80 },
        event: new Event('pointerdown'),
      });
    });

    let dropTargetPromise: Promise<boolean> | undefined;
    await act(async () => {
      dropTargetPromise = activeManager.actions.setDropTarget('a');
    });
    await dropTargetPromise;
    expect(readDomOrder(list)).toEqual(['c', 'a', 'b']);

    await act(async () => {
      activeManager.actions.stop({ event: new Event('keydown'), canceled: true });
    });

    expect(onCommit).not.toHaveBeenCalled();
    expect(readDomOrder(list)).toEqual(['a', 'b', 'c']);
  });

  it('多步预览回到原位或未发生位移时不触发 onCommit', async () => {
    let manager: DragDropManager | null = null;
    const onCommit = vi.fn<(nextItems: Array<DemoItem>, moved: SortableMoveIndices) => void>();

    render(
      <DemoHarness
        initialItems={INITIAL_ITEMS}
        onCaptureManager={(instance) => {
          manager = instance;
        }}
        onCommit={onCommit}
      />,
    );

    const activeManager = requireManager(manager);
    const list = screen.getByTestId('demo-list');

    await act(async () => {
      activeManager.actions.start({
        source: 'a',
        coordinates: { x: 10, y: 10 },
        event: new Event('pointerdown'),
      });
    });

    let dropTargetPromise: Promise<boolean> | undefined;
    await act(async () => {
      dropTargetPromise = activeManager.actions.setDropTarget('c');
    });
    await dropTargetPromise;
    expect(readDomOrder(list)).toEqual(['b', 'c', 'a']);

    await act(async () => {
      dropTargetPromise = activeManager.actions.setDropTarget('b');
    });
    await dropTargetPromise;
    expect(readDomOrder(list)).toEqual(['a', 'b', 'c']);

    await act(async () => {
      activeManager.actions.stop({ event: new Event('pointerup'), canceled: false });
    });

    expect(onCommit).not.toHaveBeenCalled();
    expect(readDomOrder(list)).toEqual(['a', 'b', 'c']);
  });

  it('拖拽期间外部列表顺序变更时自动失效当前会话且不误提交陈旧顺序', async () => {
    let manager: DragDropManager | null = null;
    const onCommit = vi.fn<(nextItems: Array<DemoItem>, moved: SortableMoveIndices) => void>();

    const ControlledHarness = ({ items }: { items: Array<DemoItem> }) => (
      <SortableProvider
        getItemId={getDemoId}
        items={items}
        renderOverlay={(item) => <div data-testid="demo-overlay">{item.id}</div>}
        onCommit={onCommit}
      >
        {({ items: displayItems }) => (
          <div data-testid="demo-list">
            <ManagerCapture
              onCapture={(instance) => {
                manager = instance;
              }}
            />
            {displayItems.map((item, index) => (
              <DemoRow key={item.id} disabled={false} index={index} item={item} />
            ))}
          </div>
        )}
      </SortableProvider>
    );

    const { rerender } = render(<ControlledHarness items={INITIAL_ITEMS} />);
    const activeManager = requireManager(manager);
    const list = screen.getByTestId('demo-list');

    await act(async () => {
      activeManager.actions.start({
        source: 'a',
        coordinates: { x: 10, y: 10 },
        event: new Event('pointerdown'),
      });
    });

    let dropTargetPromise: Promise<boolean> | undefined;
    await act(async () => {
      dropTargetPromise = activeManager.actions.setDropTarget('c');
    });
    await dropTargetPromise;
    expect(readDomOrder(list)).toEqual(['b', 'c', 'a']);

    const externalItems: Array<DemoItem> = [
      { id: 'c', label: '第三项' },
      { id: 'b', label: '第二项' },
      { id: 'a', label: '第一项' },
    ];
    rerender(<ControlledHarness items={externalItems} />);
    expect(readDomOrder(list)).toEqual(['c', 'b', 'a']);

    await act(async () => {
      activeManager.actions.stop({ event: new Event('pointerup'), canceled: false });
    });

    expect(onCommit).not.toHaveBeenCalled();
    expect(readDomOrder(list)).toEqual(['c', 'b', 'a']);
  });
});
