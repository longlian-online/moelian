import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useWorkForm } from '@/features/works/hooks/useWorkForm';
import {
  assembleWorkTagIds,
  DEFAULT_CREATE_WORK_VALUES,
  splitWorkTagsToForm,
  WORK_GROUP_MAX_LENGTH,
} from '@/features/works/work-form.schema';
import type { WorkFormValues } from '@/features/works/work-form.schema';
import { WorkFormFields } from '@/features/works/WorkFormFields';
import { queryClient } from '@/lib/query-client';

import { jsonResponse } from '../auth/auth-test-helpers';
import { resolveRequestUrl, SAMPLE_WORK_TAGS } from './works-test-helpers';

const TITLE_LABEL_RE = /书名/;
const AUTHOR_LABEL_RE = /作者/;

interface FormHarnessProps {
  defaultValues?: WorkFormValues;
  contentTypeLocked?: boolean;
  onSubmit: (values: WorkFormValues) => void;
}

const WorkFormHarness = ({
  defaultValues = DEFAULT_CREATE_WORK_VALUES,
  contentTypeLocked = false,
  onSubmit,
}: FormHarnessProps) => {
  const form = useWorkForm({
    defaultValues,
    mode: 'create',
    onSubmit,
  });

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void form.handleSubmit();
      }}
    >
      <WorkFormFields contentTypeLocked={contentTypeLocked} form={form} isSubmitting={false} />
      <button type="submit">提交表单</button>
    </form>
  );
};

const stubTagsFetch = () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      if (resolveRequestUrl(input).includes('/admin/tags/all')) {
        return jsonResponse(SAMPLE_WORK_TAGS);
      }
      return jsonResponse({}, 404);
    }),
  );
};

beforeEach(() => {
  queryClient.clear();
});

afterEach(async () => {
  cleanup();
  await queryClient.cancelQueries();
  queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const TAGS_TOGGLE_RE = /作品标签/;

describe('WorkFormFields', () => {
  it('contentTypeLocked 为 true 时禁用类型单选并展示锁定提示文案，标签区默认折叠', () => {
    stubTagsFetch();

    render(
      <QueryClientProvider client={queryClient}>
        <WorkFormHarness contentTypeLocked onSubmit={vi.fn<(values: WorkFormValues) => void>()} />
      </QueryClientProvider>,
    );

    expect(WORK_GROUP_MAX_LENGTH).toBe(32);
    expect(screen.getByText('已有章节时不可切换作品类型')).toBeTruthy();
    const mangaRadio = screen.getByRole('radio', { name: '漫画' });
    const novelRadio = screen.getByRole('radio', { name: '小说' });
    expect(mangaRadio).toHaveProperty('disabled', true);
    expect(novelRadio).toHaveProperty('disabled', true);
    expect(screen.queryByRole('radio', { name: '短篇' })).toBeNull();
    const tagsToggle = screen.getByRole('button', { name: TAGS_TOGGLE_RE });
    expect(tagsToggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: 'HE' })).toBeNull();
  });

  it('动态渲染 Ending 结局单选互斥（含非 HE/BE 项）且支持点击取消与不设定清空', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<(values: WorkFormValues) => void>();
    stubTagsFetch();

    render(
      <QueryClientProvider client={queryClient}>
        <WorkFormHarness
          defaultValues={{
            ...DEFAULT_CREATE_WORK_VALUES,
            title: '白夜回声',
            author: '星野',
          }}
          onSubmit={onSubmit}
        />
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole('button', { name: TAGS_TOGGLE_RE }));
    const heButton = await screen.findByRole('button', { name: 'HE' });
    const oeButton = screen.getByRole('button', { name: 'OE' });
    expect(heButton.getAttribute('aria-pressed')).toBe('false');
    expect(oeButton.getAttribute('aria-pressed')).toBe('false');

    await user.click(heButton);
    expect(heButton.getAttribute('aria-pressed')).toBe('true');
    expect(oeButton.getAttribute('aria-pressed')).toBe('false');

    await user.click(oeButton);
    expect(heButton.getAttribute('aria-pressed')).toBe('false');
    expect(oeButton.getAttribute('aria-pressed')).toBe('true');

    await user.click(screen.getByRole('button', { name: '不设定' }));
    expect(oeButton.getAttribute('aria-pressed')).toBe('false');

    await user.click(oeButton);
    await user.click(oeButton);
    expect(oeButton.getAttribute('aria-pressed')).toBe('false');

    await user.click(oeButton);
    await user.click(screen.getByRole('button', { name: '提交表单' }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    expect(onSubmit.mock.calls[0]?.[0].endingTagId).toBe(11);
  });

  it('支持 Genre 题材搜索与多选，且允许简介留空合法通过表单校验', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<(values: WorkFormValues) => void>();
    stubTagsFetch();

    render(
      <QueryClientProvider client={queryClient}>
        <WorkFormHarness onSubmit={onSubmit} />
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole('button', { name: TAGS_TOGGLE_RE }));
    await screen.findByRole('button', { name: '校园' });
    await user.type(screen.getByLabelText(TITLE_LABEL_RE), '夏末协奏');
    await user.type(screen.getByLabelText(AUTHOR_LABEL_RE), '花见');

    await user.click(screen.getByRole('button', { name: '校园' }));
    await user.type(screen.getByLabelText('筛选题材标签'), '音乐');
    expect(screen.queryByRole('button', { name: '校园' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '音乐社团' }));

    await user.click(screen.getByRole('button', { name: '提交表单' }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      title: '夏末协奏',
      author: '花见',
      description: '',
      genreTagIds: [1, 2],
      endingTagId: null,
    });
  });

  it('标签接口加载失败时直接外露错态并保留已选摘要，点击重试成功后保持展开', async () => {
    const user = userEvent.setup();
    let attempt = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (resolveRequestUrl(input).includes('/admin/tags/all')) {
          attempt += 1;
          if (attempt === 1) {
            return jsonResponse({ message: '服务异常' }, 500);
          }
          return jsonResponse(SAMPLE_WORK_TAGS);
        }
        return jsonResponse({}, 404);
      }),
    );

    render(
      <QueryClientProvider client={queryClient}>
        <WorkFormHarness
          defaultValues={{
            ...DEFAULT_CREATE_WORK_VALUES,
            endingTagId: 10,
            genreTagIds: [1],
          }}
          onSubmit={vi.fn<(values: WorkFormValues) => void>()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText('标签加载中…')).toBeTruthy();
    await screen.findByText('标签列表加载失败，暂无法选择或调整标签');
    expect(screen.getByText('已选结局')).toBeTruthy();
    expect(screen.getByText('题材 1 个')).toBeTruthy();
    expect(screen.queryByText('暂无结局标签，可前往标签页创建')).toBeNull();

    await user.click(screen.getByRole('button', { name: '重试加载' }));
    await screen.findByRole('button', { name: '校园' });
    expect(screen.getByRole('button', { name: TAGS_TOGGLE_RE }).getAttribute('aria-expanded')).toBe(
      'true',
    );
  });

  it('标签数量超限校验报错在折叠态直接可见，展开修正后不会自动收起', async () => {
    const user = userEvent.setup();
    stubTagsFetch();

    const tooManyGenreIds = Array.from({ length: 51 }, (_, index) => index + 1);
    render(
      <QueryClientProvider client={queryClient}>
        <WorkFormHarness
          defaultValues={{
            ...DEFAULT_CREATE_WORK_VALUES,
            title: '超限标签作品',
            author: '作者甲',
            genreTagIds: tooManyGenreIds,
          }}
          onSubmit={vi.fn<(values: WorkFormValues) => void>()}
        />
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole('button', { name: '提交表单' }));
    await screen.findByText('请检查标签');
    expect(screen.getByRole('alert').textContent).toContain('标签最多选择50个');

    const toggle = screen.getByRole('button', { name: TAGS_TOGGLE_RE });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    await user.click(toggle);
    const campusButton = await screen.findByRole('button', { name: '校园' });
    await user.click(campusButton);
    await waitFor(() => {
      expect(screen.queryByText('请检查标签')).toBeNull();
    });
    expect(screen.getByRole('button', { name: TAGS_TOGGLE_RE }).getAttribute('aria-expanded')).toBe(
      'true',
    );
    expect(screen.getByRole('button', { name: '校园' })).toBeTruthy();
  });

  it('assembleWorkTagIds 与 splitWorkTagsToForm 按 TagKind 互转并去重', () => {
    expect(assembleWorkTagIds([1, 2, 1], 11)).toEqual([1, 2, 11]);
    expect(assembleWorkTagIds([1, 2], null)).toEqual([1, 2]);
    expect(
      splitWorkTagsToForm([
        { id: 1, name: '校园', kind: 'Genre' },
        { id: 11, name: 'OE', kind: 'Ending' },
        { id: 2, name: '音乐社团', kind: 'Genre' },
      ]),
    ).toEqual({
      genreTagIds: [1, 2],
      endingTagId: 11,
    });
  });
});
