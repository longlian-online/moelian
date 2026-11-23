import { beforeEach, describe, expect, test, vi } from 'vitest';
import { create, deleteById, syncWorks, updateById } from '~/server/service/tag';
import { Prisma } from '_db';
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
	vi.mocked(dao.getByContent).mockResolvedValue(null);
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

describe('创建标签', () => {
	test('名称未被使用时可以创建', async () => {
		vi.mocked(dao.create).mockResolvedValue([]);
		await expect(create({ content: '百合', cover_id: 3 })).resolves.toEqual([]);
		expect(dao.create).toHaveBeenCalledWith({ content: '百合', cover_id: 3 });
	});

	test('存在未删除的同名标签时返回重名错误', async () => {
		vi.mocked(dao.getByContent).mockResolvedValue({
			id: 1, content: '百合', cover_id: 3,
			created_at: new Date(), updated_at: null, deleted_at: null,
		});
		await expect(create({ content: '百合', cover_id: 3 }))
			.rejects.toMatchObject({ code: ErrorMap.TAG_REPEAT.code });
		expect(dao.create).not.toHaveBeenCalled();
	});

	test('并发创建导致唯一约束冲突时返回重名错误', async () => {
		vi.mocked(dao.create).mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError(
			'Unique constraint failed', { code: 'P2002', clientVersion: Prisma.prismaVersion.client },
		));
		await expect(create({ content: '百合', cover_id: 3 }))
			.rejects.toMatchObject({ code: ErrorMap.TAG_REPEAT.code });
	});

	test('其他异常继续向上抛出', async () => {
		const error = new Error('数据库不可用');
		vi.mocked(dao.create).mockRejectedValueOnce(error);
		await expect(create({ content: '百合', cover_id: 3 })).rejects.toBe(error);
	});
});

describe('删除标签', () => {
	test('没有未删除作品关联时允许删除', async () => {
		vi.mocked(dao.countTagBindWork).mockResolvedValueOnce(0);
		vi.mocked(dao.getById).mockResolvedValueOnce({
			id: 1, content: '百合', cover_id: 3,
			created_at: new Date(), updated_at: null, deleted_at: null, Cover: null,
		});
		await deleteById(1);
		expect(dao.deleteTagWithResource).toHaveBeenCalledWith(1, 3);
	});

	test('仍有未删除作品关联时阻止删除', async () => {
		vi.mocked(dao.countTagBindWork).mockResolvedValueOnce(1);
		await expect(deleteById(1)).rejects.toMatchObject({
			code: ErrorMap.TAG_HAS_WORK.code,
			message: '该标签仍有关联作品，请先解绑后再删除',
		});
		expect(dao.deleteTagWithResource).not.toHaveBeenCalled();
	});

	test('标签不存在时不执行删除', async () => {
		vi.mocked(dao.getById).mockResolvedValueOnce(null);
		await expect(deleteById(1)).rejects.toMatchObject({ code: ErrorMap.TAG_NOT_EXISTS.code });
		expect(dao.countTagBindWork).not.toHaveBeenCalled();
		expect(dao.deleteTagWithResource).not.toHaveBeenCalled();
	});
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
