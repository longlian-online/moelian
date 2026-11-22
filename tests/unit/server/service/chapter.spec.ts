import { uuidv7 } from 'uuidv7';
import { describe, expect, test, vi } from 'vitest';

import { ContentType, ResourceType } from '~/server/lib/prisma';
import * as dao from '~/server/repository/chapter';
import * as resourceRepo from '~/server/repository/resource';
import {
  create,
  deleteById,
  getContentByID,
  updateByID,
  updateStatus,
} from '~/server/service/chapter';
import { getDirAllObjectURLs } from '~/server/service/cos';
import { getResourceURLByID } from '~/server/service/resource';
import {
  CHAPTER_UPLOADING,
  DATA_NOT_EXISTS,
  RESOURCE_NOT_READY,
  TITLE_REPEAT,
} from '~/server/types/business_exception';
import { RepositoryConflict } from '~/server/types/repository_error';
import type { Chapter, Resource } from '~~/generated/prisma/client';
import { Status } from '~~/generated/prisma/client';

vi.mock('~/server/repository/chapter');
vi.mock('~/server/repository/resource');
vi.mock('~/server/service/cos');
vi.mock('~/server/service/resource');
vi.mock('uuidv7');

describe('章节服务', () => {
  describe('创建章节', () => {
    test('标题不重复，创建成功', async () => {
      vi.mocked(dao.getWorkChapterByTitle).mockResolvedValue(null);

      await create({
        biz_no: uuidv7(),
        title: '新章节',
        content_type: 'Manga',
        work_id: 1,
      });

      expect(dao.create).toHaveBeenCalled();
    });

    test('标题重复，创建失败', async () => {
      vi.mocked(dao.create).mockRejectedValueOnce(new RepositoryConflict('TITLE_REPEAT'));

      const p = create({
        biz_no: uuidv7(),
        title: '重复章节',
        content_type: 'Novel',
        work_id: 1,
      });

      await expect(p).rejects.toBeInstanceOf(TITLE_REPEAT);
    });

    test('标题被上传批次预留时翻译为业务异常', async () => {
      vi.mocked(dao.create).mockRejectedValueOnce(new RepositoryConflict('UPLOADING'));

      await expect(
        create({ title: '上传中', content_type: 'Manga', work_id: 1 }),
      ).rejects.toBeInstanceOf(CHAPTER_UPLOADING);
    });

    test('非仓储冲突的错误原样抛出', async () => {
      const error = new Error('db down');
      vi.mocked(dao.create).mockRejectedValueOnce(error);

      await expect(create({ title: '章节', content_type: 'Manga', work_id: 1 })).rejects.toBe(
        error,
      );
    });
  });

  describe('更新章节', () => {
    test('章节不存在，更新失败', async () => {
      vi.mocked(dao.getById).mockResolvedValue(null);

      const p = updateByID(1, {
        title: '更新标题',
      });

      await expect(p).rejects.toThrow(DATA_NOT_EXISTS);
      expect(dao.update).not.toHaveBeenCalled();
    });

    test('修改了标题，标题重复，更新失败', async () => {
      vi.mocked(dao.getById).mockResolvedValue({
        title: '修改后标题',
      } as Chapter);
      vi.mocked(dao.count).mockResolvedValue(2);

      const p = updateByID(1, {
        title: '重复标题',
      });

      await expect(p).rejects.toThrow(TITLE_REPEAT);
      expect(dao.update).not.toHaveBeenCalled();
    });
    test('未修改标题，更新成功', async () => {
      vi.mocked(dao.getById).mockResolvedValue({
        title: '重复标题',
      } as Chapter);
      vi.mocked(dao.count).mockResolvedValue(1);

      await updateByID(1, {
        title: '重复标题',
      });

      expect(dao.update).toHaveBeenCalled();
    });

    test('更新成功', async () => {
      vi.mocked(dao.getById).mockResolvedValue({ id: 1 } as Chapter);
      vi.mocked(dao.count).mockResolvedValue(0);
      vi.mocked(dao.update).mockClear();

      await updateByID(1, {
        title: '新标题',
      });

      expect(dao.update).toHaveBeenCalledWith(1, { title: '新标题' });
    });
  });

  describe('删除章节', () => {
    test('章节不存在，删除失败', async () => {
      vi.mocked(dao.getById).mockResolvedValue(null);

      const p = deleteById(1);

      await expect(p).rejects.toThrow(DATA_NOT_EXISTS);
      expect(dao.deleteChapter).not.toHaveBeenCalled();
    });
  });

  describe('更新状态', () => {
    test('章节不存在，更新状态失败', async () => {
      vi.mocked(dao.getById).mockResolvedValue(null);

      const p = updateStatus(1, Status.Enable);

      await expect(p).rejects.toThrow(DATA_NOT_EXISTS);
    });

    test('启用章节，漫画资源未准备，更新失败', async () => {
      vi.mocked(dao.getById).mockResolvedValue({
        product_id: null,
        content_type: ContentType.Manga,
      } as Chapter);

      const p = updateStatus(1, Status.Enable);

      await expect(p).rejects.toThrow(RESOURCE_NOT_READY);
    });

    test('启用章节，小说内容未准备，更新失败', async () => {
      vi.mocked(dao.getById).mockResolvedValue({
        content_id: null,
        product_id: null,
        content_type: ContentType.Novel,
      } as Chapter);

      const p = updateStatus(1, Status.Enable);

      await expect(p).rejects.toThrow(RESOURCE_NOT_READY);
    });

    test('启用章节，旧版小说已有源文件时更新成功', async () => {
      vi.mocked(dao.getById).mockResolvedValue({
        content_id: 9,
        product_id: null,
        content_type: ContentType.Novel,
      } as Chapter);
      vi.mocked(dao.update).mockClear();

      await expect(updateStatus(1, Status.Enable)).resolves.toBeUndefined();
      expect(dao.update).toHaveBeenCalledWith(1, { status: Status.Enable });
    });

    test('更新状态成功', async () => {
      vi.mocked(dao.getById).mockResolvedValue({
        product_id: 1,
        content_id: 1,
        content_type: ContentType.Manga,
      } as Chapter);
      vi.mocked(dao.update).mockClear();

      await expect(updateStatus(1, Status.Enable)).resolves.toBeUndefined();
      expect(dao.update).toHaveBeenCalledWith(1, { status: Status.Enable });
    });
  });

  describe('获取内容', () => {
    test('章节不存在，获取失败', async () => {
      vi.mocked(dao.getById).mockResolvedValue(null);

      const p = getContentByID(1, 'baseURL');

      await expect(p).rejects.toThrow(DATA_NOT_EXISTS);
    });

    test('漫画内容，获取成功', async () => {
      vi.mocked(dao.getEnableById).mockResolvedValue({
        work_id: 2,
        content_type: ContentType.Manga,
        product_id: 1,
        Work: { id: 2, title: '漫画作品', author: '作者' },
      } as Awaited<ReturnType<typeof dao.getEnableById>>);
      vi.mocked(dao.listChapterForIndex).mockResolvedValue([]);
      vi.mocked(resourceRepo.getResourceById).mockResolvedValue({
        key: 'key',
      } as Resource);
      vi.mocked(getDirAllObjectURLs).mockResolvedValue(['url1', 'url2']);

      const result = await getContentByID(1, 'baseURL');

      expect(result.type).toBe(ResourceType.Manga);
    });

    test('小说内容，获取成功', async () => {
      vi.mocked(dao.getEnableById).mockResolvedValue({
        work_id: 2,
        content_type: ContentType.Novel,
        content_id: 1,
        Work: { id: 2, title: '小说作品', author: '作者' },
      } as Awaited<ReturnType<typeof dao.getEnableById>>);
      vi.mocked(dao.listChapterForIndex).mockResolvedValue([]);
      vi.mocked(getResourceURLByID).mockResolvedValue('url');

      const result = await getContentByID(1, 'baseURL');

      expect(result.type).toBe(ResourceType.Novel);
    });
  });
});
