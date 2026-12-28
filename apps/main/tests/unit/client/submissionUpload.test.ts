// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from 'vitest';
import { createApp, h } from 'vue';
import { createVuetify } from 'vuetify';

import SubmissionDashboard from '~/components/account/SubmissionDashboard.vue';

const { api, put, refresh } = vi.hoisted(() => ({
  refresh: vi.fn<(options: { silent: boolean }) => void>(),
  api: {
    createCoverUpload: vi.fn<() => Promise<unknown>>(),
    bindCover: vi.fn<() => Promise<unknown>>(),
    list: vi.fn<() => Promise<unknown>>(),
    create: vi.fn<(input: { body: unknown }) => Promise<unknown>>(),
    edit: vi.fn<(input: { params: { id: number }; body: unknown }) => Promise<unknown>>(),
    takeDownWork: vi.fn<(input: { params: { id: number } }) => Promise<unknown>>(),
    submit: vi.fn<(input: { params: { id: number } }) => Promise<unknown>>(),
    withdraw: vi.fn<(input: { params: { id: number } }) => Promise<unknown>>(),
    removeChapter: vi.fn<(input: { params: { id: number } }) => Promise<unknown>>(),
    initUpload:
      vi.fn<
        (input: { params: { workId: number }; body: { title?: string } }) => Promise<unknown>
      >(),
    presignUpload:
      vi.fn<
        (input: {
          params: { resourceId: number };
          body: { storageNames: Array<string> };
        }) => Promise<unknown>
      >(),
    commitUpload: vi.fn<(input: { body: { title?: string } }) => Promise<unknown>>(),
  },
  put: vi.fn<() => Promise<void>>(),
}));

vi.mock('@moelian/upload-engine/cover', () => ({
  generateDefaultCoverFile: async () => new File(['cover'], 'cover.webp', { type: 'image/webp' }),
}));

vi.mock('~/stores/user-auth', () => ({
  useUserAuthStore: () => ({ user: { id: 4, canSubmit: true }, refresh }),
}));
vi.mock('~/composables/useUserApi', () => ({
  useUserApi: () => ({ submissions: api }),
}));
vi.mock(import('@moelian/upload-engine/reader'), async (original) => {
  const { createReaderUploadEngine, ...shared } = await original();
  return {
    ...shared,
    createReaderUploadEngine: (deps: Parameters<typeof createReaderUploadEngine>[0]) =>
      createReaderUploadEngine({
        ...deps,
        retryMinTimeoutMs: 1,
        transport: { ...deps.transport, putObject: put },
        processorOverride: {
          processImage: async () => {
            throw Error('不应调用图片处理');
          },
          processNovelDocument: async () => ({
            blocks: [],
            wordCount: 5,
            images: [],
            indexJsonBytes: new TextEncoder().encode('章节正文'),
          }),
        },
      }),
  };
});

const work = {
  id: 9,
  contentType: 'Novel',
  title: '小城',
  author: '作者',
  description: '',
  lengthType: 'Long',
  serialStatus: 'Serializing',
  group: null,
  tags: [],
  coverUrl: null,
  status: 'Draft',
  reviewState: 'Editing',
  reason: null,
  blocked: false,
  submittedAt: null,
  chapters: [
    {
      id: 2,
      title: '已有章节',
      status: 'Draft',
      wordCount: 3,
      pageCount: null,
      pendingReplace: false,
    },
  ],
};

const mountDashboard = () => {
  vi.stubGlobal('confirm', () => true);
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp({ render: () => h(SubmissionDashboard) }).use(createVuetify());
  onTestFinished(() => {
    app.unmount();
    host.remove();
    vi.unstubAllGlobals();
  });
  app.mount(host);
  const button = (name: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent.includes(name));
  const click = async (name: string) => {
    await vi.waitFor(() => expect(button(name)?.disabled).toBe(false), { timeout: 5000 });
    button(name)?.click();
  };
  return { host, button, click };
};

it('本人作品上传失败后可重试，刷新后方可送审，待审期间锁定上传', async () => {
  vi.stubGlobal('process', Object.create(process, { getBuiltinModule: { value: undefined } }));
  vi.stubGlobal('isSecureContext', true);
  const current = structuredClone(work);
  api.list.mockImplementation(async () => ({
    accounts: [],
    works: [structuredClone(current)],
    more: false,
  }));
  api.submit.mockImplementation(async () => {
    current.reviewState = 'Pending';
    return { id: current.id };
  });
  api.initUpload.mockResolvedValue({
    resourceId: 1,
    originalProductId: null,
    files: [{ storageName: 'index.json', size: 12, url: 'https://example.org/index.json' }],
  });
  api.presignUpload.mockImplementation(async ({ params, body }) => ({
    resourceId: params.resourceId,
    files: body.storageNames.map((storageName) => ({
      storageName,
      url: 'https://example.org/' + storageName,
    })),
  }));
  api.commitUpload.mockImplementation(async ({ body }) => {
    current.chapters.push({
      id: 1,
      title: body.title ?? '初遇',
      status: 'Draft',
      wordCount: 5,
      pageCount: null,
      pendingReplace: false,
    });
    api.list.mockRejectedValueOnce(new Error('作品刷新失败'));
    return {
      chapterId: 1,
      workId: current.id,
      title: body.title ?? '初遇',
      pageCount: null,
      wordCount: 5,
      published: false,
      workPublished: false,
    };
  });
  put.mockRejectedValue(new Error('network'));
  const { host, button, click } = mountDashboard();
  await click('上传与管理');
  await vi.waitFor(
    () => expect(host.querySelector('input[type=file]:not([accept^="image/"])')).toBeTruthy(),
    { timeout: 5000 },
  );
  const input = host.querySelector('input[type=file]:not([accept^="image/"])');
  if (!input) throw Error('没有找到上传入口');
  Object.defineProperty(input, 'files', { value: [new File(['一段小说正文'], '初遇.txt')] });
  input.dispatchEvent(new Event('change'));
  await click('开始上传');
  await vi.waitFor(() => expect(button('重试失败章节')).toBeDefined());
  expect(button('提交审核')?.disabled).toBe(true);
  put.mockResolvedValue(undefined);
  await click('重试失败章节');
  await vi.waitFor(() => expect(host.textContent).toContain('作品刷新失败'));
  expect(button('提交审核')?.disabled).toBe(true);
  await click('重新加载');
  await click('提交审核');
  expect(host.textContent).toContain('初遇');
  await vi.waitFor(() => expect(button('撤回本次送审')).toBeDefined());
  expect(button('选择文件')).toBeUndefined();
  expect(host.textContent).not.toContain('上传章节');
}, 15000);

it('撤销白名单后清空投稿列表并同步账号权限', async () => {
  api.list
    .mockResolvedValueOnce({ accounts: [], works: [], more: false })
    .mockRejectedValueOnce({ status: 403 });
  const { button, click } = mountDashboard();
  await click('刷新');
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledWith({ silent: true }));
  expect(button('新建投稿')).toBeUndefined();
});

it('漫画作品允许选择多张图片和 CBZ，隐藏小说分章选项', async () => {
  api.list.mockResolvedValue({
    accounts: [],
    works: [{ ...work, id: 11, contentType: 'Manga', title: '夏日', author: '画师', chapters: [] }],
    more: false,
  });
  const { host, click } = mountDashboard();
  await click('上传与管理');
  await vi.waitFor(
    () =>
      expect(
        host.querySelector('input[type=file]:not([accept^="image/"])')?.getAttribute('accept'),
      ).toContain('.cbz'),
    { timeout: 5000 },
  );
  expect(host.textContent).not.toContain('TXT 自动分章');
  expect(host.textContent).toContain('单话漫画');
}, 15000);

it('已发布作品可只改资料，保存前不能送审', async () => {
  const current = {
    ...structuredClone(work),
    status: 'Published',
    description: '原简介',
    hasChanges: false,
    chapters: [
      {
        id: 2,
        title: '已有章节',
        status: 'Published',
        wordCount: 3,
        pageCount: null,
        pendingReplace: false,
      },
    ],
  };
  api.list.mockImplementation(async () => ({
    accounts: [],
    works: [structuredClone(current)],
    more: false,
  }));
  api.edit.mockImplementation(async ({ body }) => {
    Object.assign(current, body);
    current.hasChanges = true;
    return { id: current.id };
  });
  api.submit.mockImplementation(async () => {
    current.reviewState = 'Pending';
    return { id: current.id };
  });
  const { host, button, click } = mountDashboard();
  await click('上传与管理');
  const textarea = await vi.waitFor(() => {
    const field = host.querySelector('textarea');
    if (!field) throw Error('没有作品简介输入框');
    return field;
  });
  expect(button('提交审核')?.disabled).toBe(true);
  expect(textarea.maxLength).toBe(512);
  textarea.value = '  新简介  ';
  textarea.dispatchEvent(new Event('input'));
  await vi.waitFor(() => expect(button('保存资料')?.disabled).toBe(false));
  expect(button('提交审核')?.disabled).toBe(true);
  host.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
  await vi.waitFor(() => expect(button('提交审核')?.disabled).toBe(false));
  expect(current.description).toBe('新简介');
  await click('提交审核');
  await vi.waitFor(() => expect(button('撤回本次送审')).toBeDefined());
  expect(host.querySelector('textarea')).toBeNull();
}, 15000);

it('建书后封面上传失败只重试封面，HTTP 错误不绑定', async () => {
  api.list.mockResolvedValue({ accounts: [], works: [], more: false });
  api.create.mockClear().mockResolvedValue({ id: 44 });
  api.edit.mockClear();
  api.createCoverUpload.mockResolvedValue({ id: 7, url: 'https://example.org/cover.webp' });
  api.bindCover.mockClear().mockResolvedValue({ id: 44 });
  vi.stubGlobal(
    'fetch',
    vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValue(new Response(null, { status: 200 })),
  );
  const { host, click } = mountDashboard();
  await click('新建投稿');
  const fields = host.querySelectorAll<HTMLInputElement>('form input[maxlength]');
  for (const [index, text] of ['小城', '作者'].entries()) {
    fields.item(index).value = text;
    fields.item(index).dispatchEvent(new Event('input'));
  }
  await click('生成默认封面');
  await vi.waitFor(() => expect(host.querySelector('img[alt="作品封面"]')).toBeTruthy());
  const submit = () =>
    host.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
  submit();
  await vi.waitFor(() => expect(host.textContent).toContain('封面上传失败'));
  expect(api.bindCover).not.toHaveBeenCalled();
  submit();
  await vi.waitFor(() =>
    expect(api.bindCover).toHaveBeenCalledWith(
      { params: { id: 44 }, body: { resourceId: 7 } },
      expect.anything(),
    ),
  );
  expect(api.create).toHaveBeenCalledTimes(1);
  expect(api.edit).not.toHaveBeenCalled();
}, 15000);

it('新书入库沿用管理端默认值并保存到读者作品', async () => {
  api.list.mockResolvedValue({ accounts: [], works: [], more: false });
  api.create.mockClear();
  api.create.mockImplementation(async () => {
    api.list.mockRejectedValueOnce(new Error('network'));
    return { id: 44 };
  });
  const { host, click, button } = mountDashboard();
  await click('新建投稿');
  await vi.waitFor(() => expect(button('创建作品')?.disabled).toBe(true));
  const inputs = host.querySelectorAll<HTMLInputElement>('form input[maxlength]');
  for (const [i, text] of [' 小书 ', ' 作者 ', ' 汉化组 '].entries()) {
    const field = inputs.item(i);
    field.value = text;
    field.dispatchEvent(new Event('input'));
  }
  await vi.waitFor(() => expect(button('创建作品')?.disabled).toBe(false));
  host.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
  await vi.waitFor(() =>
    expect(api.create.mock.calls.at(-1)?.[0].body).toMatchObject({
      title: '小书',
      author: '作者',
      group: '汉化组',
      contentType: 'Manga',
      lengthType: 'Short',
      serialStatus: 'Serializing',
    }),
  );
  await vi.waitFor(() => expect(host.textContent).toContain('操作已成功'));
  expect(button('创建作品')).toBeUndefined();
  await click('重新加载');
  await vi.waitFor(() =>
    expect(api.list).toHaveBeenLastCalledWith({ query: { workId: 44 } }, expect.anything()),
  );
  expect(api.create).toHaveBeenCalledTimes(1);
}, 15000);
