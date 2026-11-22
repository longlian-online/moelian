import { describe, expect, test, vi } from 'vitest';

import * as dao from '~/server/repository/work';
import { create, detailForWeb, listForWeb, updateByID } from '~/server/service/work';
import { TITLE_REPEAT } from '~/server/types/business_exception';
import { WorkCreateReq, WorkPutReq } from '~/shared/dto/admin/work';
import type { Work } from '~~/generated/prisma/client';

vi.mock('~/server/repository/work');
vi.mock('~/server/repository/chapter');

describe('作品', () => {
  describe('创建作品', () => {
    test('创建成功', async () => {
      vi.mocked(dao.count).mockResolvedValue(0);
      vi.mocked(dao.create).mockClear();

      await create({
        biz_no: '',
        title: '',
        type_id: 0,
        content_type: 'Manga',
        author: '',
        description: '',
        status: 'Disable',
        serial_status: 'Serializing',
        length_type: 'Short',
        creator_id: 0,
      });

      expect(dao.create).toHaveBeenCalledOnce();
    });

    test('标题重复', async () => {
      vi.mocked(dao.count).mockResolvedValue(1);
      vi.mocked(dao.create).mockResolvedValue({} as Work);

      const p = create({
        biz_no: '',
        title: '',
        type_id: 0,
        content_type: 'Manga',
        author: '',
        description: '',
        status: 'Disable',
        serial_status: 'Serializing',
        length_type: 'Short',
        creator_id: 0,
      });
      await expect(p).rejects.toThrow(TITLE_REPEAT);
    });
  });

  describe('修改作品', () => {
    test('标题重复', async () => {
      vi.mocked(dao.getWorkByID).mockResolvedValue({ id: 1, title: '旧标题' } as Work);
      vi.mocked(dao.count).mockResolvedValue(1);
      const p = updateByID(1, {
        serial_status: 'Serializing',
        author: '',
        group: undefined,
        content_type: 'Manga',
        description: '',
        length_type: 'Short',
        title: '新标题',
        type_id: 0,
      });

      await expect(p).rejects.toThrow(TITLE_REPEAT);
    });
    test('修改成功', async () => {
      vi.mocked(dao.count).mockResolvedValue(0);
      vi.mocked(dao.updateById).mockClear();
      vi.mocked(dao.getWorkByID).mockResolvedValue({
        biz_no: '',
        title: '',
        type_id: 0,
        content_type: 'Manga',
        author: '',
        description: '',
        status: 'Disable',
        serial_status: 'Serializing',
        length_type: 'Short',
        creator_id: 0,
        id: 0,
        created_at: new Date(),
        updated_at: null,
        deleted_at: null,
        group: null,
        cover_id: 0,
      });
      await updateByID(1, {
        serial_status: 'Serializing',
        author: '',
        group: undefined,
        content_type: 'Manga',
        description: '',
        length_type: 'Short',
        title: '',
        type_id: 0,
      });

      expect(dao.updateById).toHaveBeenCalledWith(0, expect.objectContaining({ title: '' }));
    });
  });
});

describe('作品列表空页', () => {
  test('超出最后一页时保留总数并跳过章节查询', async () => {
    vi.mocked(dao.listForWeb).mockResolvedValue({ list: [], total: 30 });
    const { listLastChapterByWorkIDs } = await import('~/server/repository/chapter');
    vi.mocked(listLastChapterByWorkIDs).mockClear();
    expect(await listForWeb({ type: 'Manga', page: { page: 3, limit: 24 } })).toEqual({
      list: [],
      total: 30,
    });
    expect(listLastChapterByWorkIDs).not.toHaveBeenCalled();
  });
});

describe('前台作品详情最新章节', () => {
  test.each([true, false])('仅使用已发布章节查询（有已发布章节：%s）', async (hasPublished) => {
    const chapterDao = await import('~/server/repository/chapter');
    vi.mocked(dao.detailForWeb).mockResolvedValue({
      id: 10,
      biz_no: 'work',
      title: '作品',
      type_id: null,
      content_type: 'Novel',
      author: '作者',
      description: '',
      status: 'Enable',
      serial_status: 'Serializing',
      length_type: 'Short',
      creator_id: null,
      group: null,
      cover_id: null,
      created_at: new Date('2026-10-01'),
      updated_at: null,
      deleted_at: null,
      Cover: null,
      workTags: [],
    });
    const published = {
      id: 1,
      biz_no: 'chapter',
      work_id: 10,
      no: 1,
      priority: 10,
      title: '已发布章节',
      total_page: null,
      product_id: null,
      content_type: 'Novel' as const,
      status: 'Enable' as const,
      uploader_id: null,
      created_at: new Date('2026-10-01'),
      updated_at: null,
      deleted_at: null,
      content_id: null,
    };
    vi.mocked(chapterDao.getLastChapterByWorkID).mockResolvedValue({
      ...published,
      id: 2,
      status: 'Disable',
    });
    vi.mocked(chapterDao.getLastChapterByWorkIDs).mockResolvedValue(
      hasPublished ? published : null,
    );
    vi.mocked(chapterDao.listChapterForIndex).mockResolvedValue(hasPublished ? [published] : []);
    const result = await detailForWeb(10);
    expect(result.lastChapter).toEqual(hasPublished ? published : null);
    expect(result.chapters).toEqual(hasPublished ? [published] : []);
  });
});

describe('作品汉化署名', () => {
  const work = {
    title: '作品',
    author: '作者',
    description: '简介',
    contentType: 'Manga',
    lengthType: 'Short',
  };

  test('创建作品时保存去除首尾空白的组名', () => {
    expect(WorkCreateReq.parse({ ...work, group: '  汉化组  ' }).group).toBe('汉化组');
  });

  test('汉化组去除首尾空白后最多 32 个字符', () => {
    const max = '组'.repeat(32);
    expect(WorkCreateReq.parse({ ...work, group: ` ${max} ` }).group).toBe(max);
    expect(WorkCreateReq.safeParse({ ...work, group: max + '组' }).success).toBe(false);
    expect(
      WorkPutReq.safeParse({ ...work, serialStatus: 'Serializing', group: max + '组' }).success,
    ).toBe(false);
  });

  test('更新时允许清空，省略字段时保留已有组名', () => {
    const update = { ...work, serialStatus: 'Serializing' };
    expect(WorkPutReq.parse({ ...update, group: '  ' }).group).toBeNull();
    expect(WorkPutReq.parse(update).group).toBeUndefined();
  });
});
