import { describe, expect, it } from 'vitest';
import { TagBindWorksReq } from '~/shared/dto/admin/tag';

describe('批量给标签追加作品的入参校验', () => {
	it('接受字符串形式的作品 ID', () => {
		expect(TagBindWorksReq.parse({ work_ids: ['10', 11] }).work_ids).toEqual([
			10, 11,
		]);
	});

	it.each([[[]], [[0]], [[-1]], [[1.5]], [['abc']]])(
		'拒绝无效作品列表 %j',
		(ids) => {
			expect(TagBindWorksReq.safeParse({ work_ids: ids }).success).toBe(false);
		},
	);

	it('拒绝超过上限的作品数量', () => {
		const ids = Array.from({ length: 501 }, (_, index) => index + 1);
		expect(TagBindWorksReq.safeParse({ work_ids: ids }).success).toBe(false);
	});
});