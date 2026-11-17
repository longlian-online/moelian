import { beforeEach, describe, expect, test, vi } from 'vitest';
import { bindWorks, unbindWorks } from '~/server/service/tag';
import * as dao from '~/server/repository/tag';
import * as workDao from '~/server/repository/work';

vi.mock('~/server/repository/tag');
vi.mock('~/server/repository/work');

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(dao.getById).mockResolvedValue({ id: 1, content: '百合' } as never);
	vi.mocked(workDao.countValidWorksByIds).mockImplementation(
		async (ids) => ids.length,
	);
	vi.mocked(dao.batchBindWorksToTag).mockResolvedValue({ count: 2 });
	vi.mocked(dao.batchUnbindWorksFromTag).mockResolvedValue({ count: 2 });
});

describe('给标签追加作品', () => {
	test('只追加关联并返回新增与已存在的数量', async () => {
		const result = await bindWorks(1, [10, 11]);

		expect(dao.batchBindWorksToTag).toHaveBeenCalledWith(1, [10, 11]);
		expect(result).toEqual({ requested: 2, added: 2, skipped: 0 });
	});

	test('重复 id 去重后再校验，不会误判为作品不存在', async () => {
		vi.mocked(dao.batchBindWorksToTag).mockResolvedValue({ count: 2 });

		const result = await bindWorks(1, [10, 10, 11]);

		expect(workDao.countValidWorksByIds).toHaveBeenCalledWith([10, 11]);
		expect(result).toEqual({ requested: 2, added: 2, skipped: 0 });
	});

	test('部分作品此前已绑定，跳过数量正确', async () => {
		vi.mocked(dao.batchBindWorksToTag).mockResolvedValue({ count: 1 });

		const result = await bindWorks(1, [10, 11]);

		expect(result).toEqual({ requested: 2, added: 1, skipped: 1 });
	});

	test('标签不存在时抛错且不写库', async () => {
		vi.mocked(dao.getById).mockResolvedValue(null);

		await expect(bindWorks(1, [10])).rejects.toThrowError('标签不存在');
		expect(dao.batchBindWorksToTag).not.toHaveBeenCalled();
	});

	test('作品 id 非法时抛错且不写库', async () => {
		vi.mocked(workDao.countValidWorksByIds).mockResolvedValue(1);

		await expect(bindWorks(1, [10, 11])).rejects.toThrowError('参数异常');
		expect(dao.batchBindWorksToTag).not.toHaveBeenCalled();
	});
});

describe('解除标签与作品的绑定', () => {
	test('按去重后的作品 id 删除关联并返回删除数量', async () => {
		vi.mocked(dao.batchUnbindWorksFromTag).mockResolvedValue({ count: 2 });

		const result = await unbindWorks(1, [10, 10, 11]);

		expect(dao.batchUnbindWorksFromTag).toHaveBeenCalledWith(1, [10, 11]);
		expect(result).toEqual({ requested: 2, removed: 2 });
	});

	test('未绑定的作品不会计入删除数量', async () => {
		vi.mocked(dao.batchUnbindWorksFromTag).mockResolvedValue({ count: 1 });

		const result = await unbindWorks(1, [10, 11]);

		expect(result).toEqual({ requested: 2, removed: 1 });
	});

	test('标签不存在时抛错且不写库', async () => {
		vi.mocked(dao.getById).mockResolvedValue(null);

		await expect(unbindWorks(1, [10])).rejects.toThrowError('标签不存在');
		expect(dao.batchUnbindWorksFromTag).not.toHaveBeenCalled();
	});
});