import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, test, vi } from 'vitest';
import { create, deleteById, updateById } from '~/server/service/tag';
import { useDB } from '~/server/utils/db';
import { ErrorMap } from '~/shared/errors';
import { countTagBindWork } from '~/server/repository/tag';

const testDatabaseUrl = vi.hoisted(() => {
	const url = process.env.TAG_TEST_DATABASE_URL;
	return url && /^postgresql:\/\/[^@]*@127\.0\.0\.1:\d+\/moelian_tag_test$/.test(url)
		? url
		: undefined;
});

vi.mock('~/server/utils/db', async () => {
	const { PrismaClient } = await import('_db');
	const client = new PrismaClient({
		datasourceUrl: testDatabaseUrl ?? 'postgresql://invalid@127.0.0.1:1/moelian_tag_test',
	});
	return { useDB: () => client };
});

describe.skipIf(!testDatabaseUrl)('后台标签更新 PostgreSQL 事务', () => {
	const db = useDB();
	afterAll(() => db.$disconnect());

	const createCover = (status: 'Enable' | 'Disable' = 'Disable') => db.resource.create({
		data: { type: 'Cover', name: '标签测试', key: randomUUID(), ext: 'webp', size: 1, status },
	});
	const createTag = (coverId?: number) => db.tag.create({
		data: { content: randomUUID(), cover_id: coverId },
	});
	const createBoundWork = (tagId: number, status: 'Enable' | 'Disable', deletedAt: Date | null) => db.work.create({
		data: {
			biz_no: randomUUID(), title: '标签删除测试', content_type: 'Manga',
			author: '测试', description: '', length_type: 'Short',
			status, deleted_at: deletedAt,
			workTags: { create: { tag_id: tagId } },
		},
	});

	test('作品软删除后的历史关联不阻挡删除标签', async () => {
		const tag = await createTag();
		await createBoundWork(tag.id, 'Enable', new Date());
		await createBoundWork(tag.id, 'Disable', new Date());
		await expect(countTagBindWork(tag.id)).resolves.toBe(0);
		await deleteById(tag.id);
		const deleted = await db.tag.findUniqueOrThrow({ where: { id: tag.id } });
		expect(deleted.deleted_at).toBeInstanceOf(Date);
		expect(await db.workTags.count({ where: { tag_id: tag.id } })).toBe(2);
	});

	test.each(['Enable', 'Disable'] as const)('未删除的 %s 作品仍阻止标签删除', async (status) => {
		const tag = await createTag();
		await createBoundWork(tag.id, 'Enable', new Date());
		await createBoundWork(tag.id, status, null);
		await expect(countTagBindWork(tag.id)).resolves.toBe(1);
		await expect(deleteById(tag.id)).rejects.toMatchObject({ code: ErrorMap.TAG_HAS_WORK.code });
		await expect(db.tag.findUniqueOrThrow({ where: { id: tag.id } }))
			.resolves.toMatchObject({ deleted_at: null });
	});

	test('只改名时保留现有封面，也允许没有封面的存量标签改名', async () => {
		const cover = await createCover();
		for (const coverId of [cover.id, undefined]) {
			const tag = await createTag(coverId);
			const content = randomUUID();
			await updateById(tag.id, { content, cover_id: undefined });
			await expect(db.tag.findUniqueOrThrow({ where: { id: tag.id } }))
				.resolves.toMatchObject({ content, cover_id: coverId ?? null });
		}
	});

	test('同时换封面时保存名称并启用新资源', async () => {
		const tag = await createTag();
		const cover = await createCover();
		const content = randomUUID();
		await updateById(tag.id, { content, cover_id: cover.id });
		await expect(db.tag.findUniqueOrThrow({ where: { id: tag.id } }))
			.resolves.toMatchObject({ content, cover_id: cover.id });
		await expect(db.resource.findUniqueOrThrow({ where: { id: cover.id } }))
			.resolves.toMatchObject({ status: 'Enable' });
	});

	test('换封面后旧封面进入清理等待期，新封面保持启用', async () => {
		const oldCover = await createCover('Enable');
		await db.resource.update({
			where: { id: oldCover.id }, data: { updated_at: new Date(0) },
		});
		const tag = await createTag(oldCover.id);
		const newCover = await createCover();
		const beforeUpdate = new Date();
		await updateById(tag.id, { cover_id: newCover.id });
		const retired = await db.resource.findUniqueOrThrow({ where: { id: oldCover.id } });
		expect(retired.status).toBe('Disable');
		expect(retired.updated_at.getTime()).toBeGreaterThanOrEqual(beforeUpdate.getTime());
		await expect(db.resource.findUniqueOrThrow({ where: { id: newCover.id } }))
			.resolves.toMatchObject({ status: 'Enable' });
	});

	test('重复提交同一封面保持启用，只改名也不影响封面状态', async () => {
		const cover = await createCover('Enable');
		const tag = await createTag(cover.id);
		await updateById(tag.id, { cover_id: cover.id });
		await updateById(tag.id, { content: randomUUID() });
		await expect(db.resource.findUniqueOrThrow({ where: { id: cover.id } }))
			.resolves.toMatchObject({ status: 'Enable' });
	});

	test('其他标签仍使用旧封面时保留，最后一个标签换封面后停用', async () => {
		const shared = await createCover('Enable');
		const first = await createTag(shared.id);
		const second = await createTag(shared.id);
		const replacement = await createCover();
		await updateById(first.id, { cover_id: replacement.id });
		await expect(db.resource.findUniqueOrThrow({ where: { id: shared.id } }))
			.resolves.toMatchObject({ status: 'Enable' });
		await updateById(second.id, { cover_id: replacement.id });
		await expect(db.resource.findUniqueOrThrow({ where: { id: shared.id } }))
			.resolves.toMatchObject({ status: 'Disable' });
	});

	test('作品仍使用旧封面时保持启用', async () => {
		const shared = await createCover('Enable');
		const tag = await createTag(shared.id);
		await db.work.create({ data: {
			biz_no: randomUUID(), title: '共享封面测试', content_type: 'Manga',
			author: '测试', description: '', length_type: 'Short', cover_id: shared.id,
		} });
		const replacement = await createCover();
		await updateById(tag.id, { cover_id: replacement.id });
		await expect(db.resource.findUniqueOrThrow({ where: { id: shared.id } }))
			.resolves.toMatchObject({ status: 'Enable' });
	});

	test('名称冲突时整体回滚，新旧封面和标签保持原状', async () => {
		const oldCover = await createCover('Enable');
		const tag = await createTag(oldCover.id);
		const occupied = await createTag();
		const replacement = await createCover();
		await expect(updateById(tag.id, { content: occupied.content, cover_id: replacement.id }))
			.rejects.toMatchObject({ code: ErrorMap.TAG_REPEAT.code });
		await expect(db.tag.findUniqueOrThrow({ where: { id: tag.id } }))
			.resolves.toMatchObject({ content: tag.content, cover_id: oldCover.id });
		await expect(db.resource.findUniqueOrThrow({ where: { id: oldCover.id } }))
			.resolves.toMatchObject({ status: 'Enable' });
		await expect(db.resource.findUniqueOrThrow({ where: { id: replacement.id } }))
			.resolves.toMatchObject({ status: 'Disable' });
	});

	test('并发换封面后只保留最终封面启用，中间封面进入清理流程', async () => {
		const oldCover = await createCover('Enable');
		const tag = await createTag(oldCover.id);
		const first = await createCover();
		const second = await createCover();
		await Promise.all([
			updateById(tag.id, { cover_id: first.id }),
			updateById(tag.id, { cover_id: second.id }),
		]);
		const updated = await db.tag.findUniqueOrThrow({ where: { id: tag.id } });
		const covers = await db.resource.findMany({
			where: { id: { in: [oldCover.id, first.id, second.id] } },
		});
		expect(covers).toHaveLength(3);
		for (const cover of covers) {
			expect(cover.status).toBe(cover.id === updated.cover_id ? 'Enable' : 'Disable');
		}
	});

	test('新封面已不存在时返回业务错误，名称和封面一起保留', async () => {
		const cover = await createCover();
		const tag = await createTag(cover.id);
		await expect(updateById(tag.id, { content: randomUUID(), cover_id: 2147483647 }))
			.rejects.toMatchObject({ code: ErrorMap.RESOURCE_NOT_READY.code });
		await expect(db.tag.findUniqueOrThrow({ where: { id: tag.id } }))
			.resolves.toMatchObject({ content: tag.content, cover_id: cover.id });
	});

	test('允许改名为已软删除标签的名称', async () => {
		const tag = await createTag();
		const deleted = await db.tag.create({
			data: { content: randomUUID(), deleted_at: new Date() },
		});
		await expect(updateById(tag.id, { content: deleted.content, cover_id: undefined }))
			.resolves.toMatchObject({ content: deleted.content });
	});

	test('删除标签后可以重新创建同名标签并保留旧记录', async () => {
		const oldCover = await createCover();
		const tag = await createTag(oldCover.id);
		await deleteById(tag.id);
		const newCover = await createCover();
		await create({ content: tag.content, cover_id: newCover.id });
		const active = await db.tag.findFirstOrThrow({
			where: { content: tag.content, deleted_at: null },
		});
		expect(active.id).not.toBe(tag.id);
		expect(active.cover_id).toBe(newCover.id);
		const deleted = await db.tag.findUniqueOrThrow({ where: { id: tag.id } });
		expect(deleted.deleted_at).toBeInstanceOf(Date);
	});
});
