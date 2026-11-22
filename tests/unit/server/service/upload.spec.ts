import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as repo from '~/server/repository/upload';
import * as cos from '~/server/service/cos';
import {
  cleanExpiredUploads,
  completeUploadChapter,
  getUploadBatch,
} from '~/server/service/upload';
import { DATA_NOT_EXISTS, UNAUTHORIZED_OPERATION } from '~/server/types/business_exception';
import { RepositoryConflict } from '~/server/types/repository_error';

const EXTRACT_MANGA_PREFIX_PATTERN = /^ExtractManga\//;

vi.mock('~/server/repository/upload');
vi.mock('~/server/service/cos');
vi.mock('~/server/lib/winston');
const firstChapter = (b: repo.UploadBatchRecord) => {
  const chapter = b.chapters[0];
  if (!chapter) throw new Error('expected at least one chapter in test batch');
  return chapter;
};
const batch = (): repo.UploadBatchRecord => ({
  id: 'batch-1',
  request_id: 'req',
  owner_id: 1,
  work_id: 2,
  content_type: 'Manga' as const,
  status: 'Pending' as const,
  expires_at: new Date(Date.now() + 3600000),
  created_at: new Date(),
  cleaned_at: null,
  chapters: [
    {
      id: 1,
      batch_id: 'batch-1',
      client_id: 'c1',
      title: '第一话',
      no: 1,
      chapter_id: null,
      target_chapter_id: null,
      original_product_id: null,
      original_content_id: null,
      prefix: 'ExtractManga/batch-1/c1/',
      files: [{ name: '000001.webp', size: 123 }],
    },
  ],
});
const twoChapters = (): repo.UploadBatchRecord => {
  const b = batch();
  const chapter = firstChapter(b);
  b.chapters.push({
    ...chapter,
    id: 2,
    client_id: 'c2',
    prefix: 'UploadStaging/batch-1/c2/',
  });
  chapter.prefix = 'UploadStaging/batch-1/c1/';
  return b;
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(repo.createProductCandidate).mockResolvedValue(100);
  vi.mocked(cos.promoteDirectoryObjects).mockImplementation(async (_source, destination, files) =>
    files.map((file) => ({ key: destination + file.name, size: file.size })),
  );
  vi.mocked(repo.getBatch).mockResolvedValue(batch());
  vi.mocked(repo.touchBatch).mockResolvedValue(true);
});
describe('上传完整性与访问边界', () => {
  it('禁止其他用户访问批次', async () => {
    await expect(getUploadBatch('batch-1', 9)).rejects.toThrow(UNAUTHORIZED_OPERATION);
    expect(cos.listDirectoryObjects).not.toHaveBeenCalled();
  });
  it('过期批次不再签发地址', async () => {
    vi.mocked(repo.getBatch).mockResolvedValue({
      ...batch(),
      expires_at: new Date(0),
    });
    await expect(getUploadBatch('batch-1', 1)).rejects.toThrow('上传批次已过期或已完成');
    expect(cos.getPresignedUploadUrl).not.toHaveBeenCalled();
  });
  it('按COS实际大小判断已上传，只给缺失文件签发地址', async () => {
    vi.mocked(cos.listDirectoryObjects).mockResolvedValue([
      { key: 'ExtractManga/batch-1/c1/000001.webp', size: 122 },
    ]);
    vi.mocked(cos.getPresignedUploadUrl).mockReturnValue('signed-put');
    const result = await getUploadBatch('batch-1', 1);
    expect(result.chapters[0]?.files[0]).toMatchObject({
      uploaded: false,
      url: 'signed-put',
    });
  });
  it('任一文件缺失则不提交章节', async () => {
    vi.mocked(cos.listDirectoryObjects).mockResolvedValue([]);
    await expect(completeUploadChapter('batch-1', 'c1', 1)).rejects.toThrow(
      '文件缺失或大小不符，请重试上传',
    );
    expect(repo.completeChapter).not.toHaveBeenCalled();
  });
  it('全部文件大小匹配才提交，并返回章节id', async () => {
    vi.mocked(cos.listDirectoryObjects).mockResolvedValue([
      { key: 'ExtractManga/batch-1/c1/000001.webp', size: 123 },
    ]);
    vi.mocked(repo.completeChapter).mockResolvedValue(7);
    await expect(completeUploadChapter('batch-1', 'c1', 1)).resolves.toEqual({
      chapterId: 7,
    });
  });
  it('重复完成直接返回原章节，不再访问COS', async () => {
    const b = batch();
    firstChapter(b).chapter_id = 7;
    vi.mocked(repo.getBatch).mockResolvedValue(b);
    await expect(completeUploadChapter('batch-1', 'c1', 1)).resolves.toEqual({
      chapterId: 7,
    });
    expect(cos.listDirectoryObjects).not.toHaveBeenCalled();
  });
  it('拒绝多余的漫画文件，避免未确认内容出现在阅读器', async () => {
    vi.mocked(cos.listDirectoryObjects).mockResolvedValue([
      { key: 'ExtractManga/batch-1/c1/000001.webp', size: 123 },
      { key: 'ExtractManga/batch-1/c1/extra.webp', size: 3 },
    ]);
    await expect(completeUploadChapter('batch-1', 'c1', 1)).rejects.toThrow(
      '文件缺失或大小不符，请重试上传',
    );
  });
});

describe('小说索引与批次清理', () => {
  it('拒绝索引引用未上传的插图', async () => {
    const b = batch();
    b.content_type = 'Novel';
    const chapter = firstChapter(b);
    chapter.prefix = 'ExtractNovel/b/c/';
    chapter.files = [{ name: 'index.json', size: 12 }];
    vi.mocked(repo.getBatch).mockResolvedValue(b);
    vi.mocked(cos.listDirectoryObjects).mockResolvedValue([
      { key: 'ExtractNovel/b/c/index.json', size: 12 },
    ]);
    vi.mocked(cos.readTextObject).mockResolvedValue(
      JSON.stringify([{ type: 'img', url: 'missing' }]),
    );
    await expect(completeUploadChapter('batch-1', 'c1', 1)).rejects.toThrow('插图');
    expect(repo.completeChapter).not.toHaveBeenCalled();
  });
  it('索引与插图都有效才提交小说章节', async () => {
    const b = batch();
    b.content_type = 'Novel';
    const chapter = firstChapter(b);
    chapter.prefix = 'ExtractNovel/b/c/';
    chapter.files = [
      { name: 'index.json', size: 12 },
      { name: 'placeholder_1.png', size: 3 },
    ];
    vi.mocked(repo.getBatch).mockResolvedValue(b);
    vi.mocked(cos.listDirectoryObjects).mockResolvedValue([
      { key: 'ExtractNovel/b/c/index.json', size: 12 },
      { key: 'ExtractNovel/b/c/placeholder_1.png', size: 3 },
    ]);
    vi.mocked(cos.readTextObject).mockResolvedValue(
      JSON.stringify([
        { type: 'text', content: '正文' },
        { type: 'img', url: 'placeholder_1' },
      ]),
    );
    vi.mocked(repo.completeChapter).mockResolvedValue(8);
    await expect(completeUploadChapter('batch-1', 'c1', 1)).resolves.toEqual({
      chapterId: 8,
    });
  });
  it('过期批次清理临时目录，不删除正式章节产物', async () => {
    const b = batch();
    b.status = 'Expired';
    const chapter = firstChapter(b);
    chapter.prefix = 'UploadStaging/b/c1/';
    const done = {
      ...chapter,
      id: 2,
      client_id: 'c2',
      chapter_id: 9,
      prefix: 'UploadStaging/b/c2/',
    };
    vi.mocked(repo.expireBatches).mockResolvedValue([{ ...b, Chapters: [...b.chapters, done] }]);
    await cleanExpiredUploads();
    expect(cos.deleteObjectByKey).toHaveBeenCalledTimes(2);
    expect(cos.deleteObjectByKey).toHaveBeenCalledWith('UploadStaging/b/c1/');
    expect(repo.markBatchCleaned).toHaveBeenCalledWith('batch-1');
  });
});

it('确认时隔离上传目录与正式资源目录，旧PUT不作用于正式产物', async () => {
  vi.mocked(cos.listDirectoryObjects).mockResolvedValue([
    { key: 'ExtractManga/batch-1/c1/000001.webp', size: 123 },
  ]);
  vi.mocked(repo.completeChapter).mockResolvedValue(7);
  await completeUploadChapter('batch-1', 'c1', 1);
  expect(cos.promoteDirectoryObjects).toHaveBeenCalled();
  const call = vi.mocked(cos.promoteDirectoryObjects).mock.calls[0];
  expect(call).toBeDefined();
  const [source, destination] = call ?? ['', ''];
  expect(destination).not.toBe(source);
  expect(destination).toMatch(EXTRACT_MANGA_PREFIX_PATTERN);
});

it('复制后再次校验索引，复制期间变化的非法正文不能入库', async () => {
  const b = batch();
  b.content_type = 'Novel';
  const chapter = firstChapter(b);
  chapter.files = [{ name: 'index.json', size: 12 }];
  vi.mocked(repo.getBatch).mockResolvedValue(b);
  vi.mocked(cos.listDirectoryObjects).mockResolvedValue([
    { key: chapter.prefix + 'index.json', size: 12 },
  ]);
  vi.mocked(cos.readTextObject)
    .mockResolvedValueOnce(JSON.stringify([{ type: 'text', content: '有效正文' }]))
    .mockResolvedValueOnce('invalid');
  await expect(completeUploadChapter('batch-1', 'c1', 1)).rejects.toThrow('索引格式');
  expect(repo.completeChapter).not.toHaveBeenCalled();
});

it('暂存目录删除失败时保留批次待重试，并继续清理其他批次', async () => {
  const failed = 'UploadStaging/batch-1/c1/';
  const next = 'UploadStaging/batch-2/c1/';
  const chapter = firstChapter(batch());
  vi.mocked(repo.expireBatches).mockResolvedValue([
    { ...batch(), Chapters: [{ ...chapter, prefix: failed }] },
    { ...batch(), id: 'batch-2', Chapters: [{ ...chapter, prefix: next }] },
  ]);
  vi.mocked(cos.deleteObjectByKey).mockRejectedValueOnce(Error('COS 超时'));

  await cleanExpiredUploads();

  expect(cos.deleteObjectByKey).toHaveBeenCalledWith(next);
  expect(repo.markBatchCleaned).toHaveBeenCalledTimes(1);
  expect(repo.markBatchCleaned).toHaveBeenCalledWith('batch-2');
});

describe('单章刷新与冲突翻译', () => {
  it('指定章节时只列出并签名该章节', async () => {
    vi.mocked(repo.getBatch).mockResolvedValue(twoChapters());
    vi.mocked(cos.listDirectoryObjects).mockResolvedValue([]);
    vi.mocked(cos.getPresignedUploadUrl).mockReturnValue('signed');
    const view = await getUploadBatch('batch-1', 1, 'c2');
    expect(cos.listDirectoryObjects).toHaveBeenCalledWith('UploadStaging/batch-1/c2/');
    expect(cos.getPresignedUploadUrl).toHaveBeenCalledTimes(1);
    expect(view.chapters.map((c) => c.clientId)).toEqual(['c2']);
  });
  it('完整视图一次列出整个暂存目录', async () => {
    vi.mocked(repo.getBatch).mockResolvedValue(twoChapters());
    vi.mocked(cos.listDirectoryObjects).mockResolvedValue([]);
    const view = await getUploadBatch('batch-1', 1);
    expect(cos.listDirectoryObjects).toHaveBeenCalledTimes(1);
    expect(cos.listDirectoryObjects).toHaveBeenCalledWith('UploadStaging/batch-1/');
    expect(view.chapters).toHaveLength(2);
  });
  it('指定不存在的章节时拒绝且不签发地址', async () => {
    await expect(getUploadBatch('batch-1', 1, 'missing')).rejects.toThrow(DATA_NOT_EXISTS);
    expect(cos.getPresignedUploadUrl).not.toHaveBeenCalled();
  });
  it('仓储冲突原因翻译成面向用户的业务异常', async () => {
    vi.mocked(cos.listDirectoryObjects).mockResolvedValue([
      { key: 'ExtractManga/batch-1/c1/000001.webp', size: 123 },
    ]);
    vi.mocked(repo.completeChapter).mockRejectedValue(new RepositoryConflict('CONTENT_CHANGED'));
    await expect(completeUploadChapter('batch-1', 'c1', 1)).rejects.toMatchObject({
      code: 40012,
      message: '章节内容已变更，请重新创建上传批次',
    });
  });
});
