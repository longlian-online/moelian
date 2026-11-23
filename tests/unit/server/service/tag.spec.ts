import { beforeEach, describe, expect, test, vi } from 'vitest';
import { syncWorks, updateById } from '~/server/service/tag';
import * as dao from '~/server/repository/tag';
import * as workDao from '~/server/repository/work';
import { ErrorMap } from '~/shared/errors';

const db = vi.hoisted(() => ({
	$transaction: vi.fn(),
}));
vi.mock('~/server/utils/db', () => ({
	pagination: ({ page, limit }: { page: number; limit: number }) => ({
		skip: (page - 1) * limit,
		take: limit,
	}),
	useDB: () => db,
}));
vi.mock('~/server/repository/tag');
vi.mock('~/server/repository/work');

beforeEach(() => {
	vi.clearAllMocks();
	db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) =>
		fn(db),
	);
	vi.mocked(dao.getById).mockResolvedValue({ id: 1, content: '百合' } as never);
	vi.mocked(workDao.countValidWorksByIds).mockImplementation(
		async (ids) => ids.length,
	);
	vi.mocked(dao.batchBindWorksToTag).mockResolvedValue({ count: 2 });
	vi.mocked(dao.batchUnbindWorksFromTag).mockResolvedValue({ count: 1 });
});

describe('更新标签', () => {
	test('只提交名称时保留原有封面', async () => {
		const updated = { id: 1, content: '恋爱', cover_id: 3, created_at: new Date(), updated_at: null, deleted_at: null };
		vi.mocked(dao.update).mockResolvedValue(updated);

		await expect(updateById(1, { content: '恋爱' })).resolves.toEqual(updated);
		expect(dao.update).toHaveBeenCalledWith(1, { content: '恋爱' });
	});

	test('标签不存在时返回业务错误', async () => {
		vi.mocked(dao.getById).mockResolvedValue(null);

		await expect(updateById(1, { content: '恋爱' }))
			.rejects.toMatchObject({ code: ErrorMap.TAG_NOT_EXISTS.code });
		expect(dao.update).not.toHaveBeenCalled();
	});
});

describe('按勾选结果同步标签关联', () => {
	test('bound 为 true 的新增、为 false 的删除，并返回各自数量', async () => {
		const result = await syncWorks(1, [
			{ workId: 10, bound: true },
			{ workId: 11, bound: true },
			{ workId: 12, bound: false },
		]);

		expect(dao.batchBindWorksToTag).toHaveBeenCalledWith(1, [10, 11], db);
		expect(dao.batchUnbindWorksFromTag).toHaveBeenCalledWith(1, [12], db);
		expect(result).toEqual({ added: 2, removed: 1 });
	});

	test('同一作品重复出现时以最后一次为准', async () => {
		await syncWorks(1, [
			{ workId: 10, bound: true },
			{ workId: 10, bound: false },
		]);

		expect(dao.batchBindWorksToTag).toHaveBeenCalledWith(1, [], db);
		expect(dao.batchUnbindWorksFromTag).toHaveBeenCalledWith(1, [10], db);
	});

	test('作品 id 只校验一次', async () => {
		await syncWorks(1, [
			{ workId: 10, bound: true },
			{ workId: 10, bound: false },
		]);

		expect(workDao.countValidWorksByIds).toHaveBeenCalledWith([10]);
	});

	test('标签不存在时抛错且不写库', async () => {
		vi.mocked(dao.getById).mockResolvedValue(null);

		await expect(
			syncWorks(1, [{ workId: 10, bound: true }]),
		).rejects.toThrowError('标签不存在');
		expect(db.$transaction).not.toHaveBeenCalled();
	});

	test('作品 id 非法时抛错且不写库', async () => {
		vi.mocked(workDao.countValidWorksByIds).mockResolvedValue(1);

		await expect(
			syncWorks(1, [
				{ workId: 10, bound: true },
				{ workId: 11, bound: true },
			]),
		).rejects.toThrowError('参数异常');
		expect(db.$transaction).not.toHaveBeenCalled();
	});
});
