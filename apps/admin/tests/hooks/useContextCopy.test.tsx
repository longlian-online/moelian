import { toast } from '@heroui/react';
import { cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useContextCopy } from '@/hooks/useContextCopy';

const ContextCopyHarness = ({
  title,
  description,
}: {
  title: string | null;
  description: string;
}) => {
  const { createContextCopyHandler } = useContextCopy();
  return (
    <div>
      <span onContextMenu={createContextCopyHandler(title, '作品标题')}>{title ?? ''}</span>
      <textarea
        aria-label="简介"
        defaultValue={description}
        onContextMenu={createContextCopyHandler(description, '简介')}
      />
    </div>
  );
};

const stubClipboard = (writeText: (text: string) => Promise<void>) => {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useContextCopy', () => {
  it('右键非空文本时拦截默认菜单、写入剪贴板并弹出成功提示', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    stubClipboard(writeText);
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => '');

    render(<ContextCopyHarness description="一段简介" title="白夜回声" />);

    const titleEl = screen.getByText('白夜回声');
    const event = createEvent.contextMenu(titleEl);
    fireEvent(titleEl, event);

    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('白夜回声');
      expect(successSpy).toHaveBeenCalledWith('已复制作品标题');
    });
  });

  it('内容为空或仅空白时不拦截默认菜单且不写入剪贴板', () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    stubClipboard(writeText);
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => '');

    render(<ContextCopyHarness description="   " title={null} />);

    const textarea = screen.getByLabelText('简介');
    const event = createEvent.contextMenu(textarea);
    fireEvent(textarea, event);

    expect(event.defaultPrevented).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
    expect(successSpy).not.toHaveBeenCalled();
  });

  it('输入框内存在选区时优先复制选中文本，写入失败时弹出失败提示', async () => {
    const writeText = vi
      .fn<(text: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('denied'));
    stubClipboard(writeText);
    const dangerSpy = vi.spyOn(toast, 'danger').mockImplementation(() => '');

    render(<ContextCopyHarness description="前文重点片段后文" title="白夜回声" />);

    const textarea = screen.getByLabelText<HTMLTextAreaElement>('简介');
    textarea.setSelectionRange(2, 6);
    fireEvent.contextMenu(textarea);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('重点片段');
      expect(dangerSpy).toHaveBeenCalledWith('复制失败，请手动复制');
    });
  });

  it('按住 Shift 右键或浏览器无剪贴板能力时放行默认菜单', () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    stubClipboard(writeText);
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => '');

    render(<ContextCopyHarness description="一段简介" title="白夜回声" />);

    const titleEl = screen.getByText('白夜回声');
    const shiftEvent = createEvent.contextMenu(titleEl, { shiftKey: true });
    fireEvent(titleEl, shiftEvent);
    expect(shiftEvent.defaultPrevented).toBe(false);
    expect(writeText).not.toHaveBeenCalled();

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    const noClipboardEvent = createEvent.contextMenu(titleEl);
    fireEvent(titleEl, noClipboardEvent);
    expect(noClipboardEvent.defaultPrevented).toBe(false);
    expect(successSpy).not.toHaveBeenCalled();
  });
});
