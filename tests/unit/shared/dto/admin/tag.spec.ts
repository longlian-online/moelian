import { describe, expect, it } from 'vitest';
import { TagSaveReq, TagSyncWorksReq, TagUpdateReq } from '~/shared/dto/admin/tag';

describe('标签封面入参校验', () => {
	it('创建时必须提交封面', () => {
		const result = TagSaveReq.safeParse({ content: '百合' });
		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.issues[0].message).toBe('请先上传封面图片');
		}
	});

	it.each([null, '', 0, -1, 1.5, 'abc'])('创建时拒绝无效封面 ID %j', (coverId) => {
		expect(TagSaveReq.safeParse({ content: '百合', cover_id: coverId }).success).toBe(false);
	});

	it('创建时接受有效封面 ID', () => {
		expect(TagSaveReq.parse({ content: '百合', cover_id: '12' }))
			.toEqual({ content: '百合', cover_id: 12 });
	});

	it('编辑时允许省略封面只修改名称', () => {
		expect(TagUpdateReq.parse({ id: 1, content: '恋爱' }))
			.toEqual({ id: 1, content: '恋爱' });
	});

	it('编辑时允许提交新封面', () => {
		expect(TagUpdateReq.parse({ id: 1, content: '恋爱', cover_id: 12 }))
			.toEqual({ id: 1, content: '恋爱', cover_id: 12 });
	});
});

describe('同步标签关联的入参校验', () => {
	it('接受字符串形式的作品 ID 和布尔绑定状态', () => {
		expect(
			TagSyncWorksReq.parse({
				bindings: [
					{ workId: '12', bound: true },
					{ workId: 8, bound: false },
				],
			}),
		).toEqual({
			bindings: [
				{ workId: 12, bound: true },
				{ workId: 8, bound: false },
			],
		});
	});

	it('拒绝空列表', () => {
		expect(TagSyncWorksReq.safeParse({ bindings: [] }).success).toBe(false);
	});

	it.each([[0], [-1], [1.5], ['abc']])('拒绝无效作品 ID %j', (workId) => {
		expect(
			TagSyncWorksReq.safeParse({ bindings: [{ workId, bound: true }] })
				.success,
		).toBe(false);
	});

	it('拒绝缺少绑定状态的条目', () => {
		expect(
			TagSyncWorksReq.safeParse({ bindings: [{ workId: 1 }] }).success,
		).toBe(false);
	});

	it('拒绝超过上限的条目数量', () => {
		const bindings = Array.from({ length: 501 }, (_, index) => ({
			workId: index + 1,
			bound: true,
		}));
		expect(TagSyncWorksReq.safeParse({ bindings }).success).toBe(false);
	});
});
