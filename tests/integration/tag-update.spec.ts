import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, test, vi } from 'vitest';
import { updateById } from '~/server/service/tag';
import { useDB } from '~/server/utils/db';
import { ErrorMap } from '~/shared/errors';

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

	const createCover = () => db.resource.create({
		data: { type: 'Cover', name: '标签测试', key: randomUUID(), ext: 'webp', size: 1 },
	});
	const createTag = (coverId?: number) => db.tag.create({
		data: { content: randomUUID(), cover_id: coverId },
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

	test('新封面已不存在时返回业务错误，名称和封面一起保留', async () => {
		const cover = await createCover();
		const tag = await createTag(cover.id);
		await expect(updateById(tag.id, { content: randomUUID(), cover_id: 2147483647 }))
			.rejects.toMatchObject({ code: ErrorMap.RESOURCE_NOT_READY.code });
		await expect(db.tag.findUniqueOrThrow({ where: { id: tag.id } }))
			.resolves.toMatchObject({ content: tag.content, cover_id: cover.id });
	});

	test('与软删除标签重名时也返回重名错误', async () => {
		const tag = await createTag();
		const deleted = await db.tag.create({
			data: { content: randomUUID(), deleted_at: new Date() },
		});
		await expect(updateById(tag.id, { content: deleted.content, cover_id: undefined }))
			.rejects.toMatchObject({ code: ErrorMap.TAG_REPEAT.code });
	});
});
