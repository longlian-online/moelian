import { z } from 'zod';
import { PageRequestSchema } from '#shared/dto';

export const TagAdminListReq = PageRequestSchema.extend({
	id: z.coerce.number().optional(),
	content: z.string().optional(),
});

export const TagSaveReq = z.object({
	content: z.string().min(1, '标签名称不能为空'),
	cover_id: z.coerce
		.number({ error: '请先上传封面图片' })
		.int()
		.positive('封面图资源ID必须为正整数'),
});

export const TagUpdateReq = TagSaveReq.extend({
	id: z.coerce.number().positive('标签ID必须为正整数'),
	cover_id: TagSaveReq.shape.cover_id.optional(),
});

export const TagDeleteReq = z.object({
	id: z.coerce.number().positive('标签ID必须为正整数'),
});

export const TagSyncWorksReq = z.object({
	bindings: z
		.array(
			z.object({
				workId: z.coerce.number().int().positive('作品ID必须为正整数'),
				bound: z.boolean(),
			}),
		)
		.min(1, '请至少修改一个作品')
		.max(500, '一次最多修改 500 个作品'),
});
export type TagSyncWorksReq = z.infer<typeof TagSyncWorksReq>;

export type TagWorksBinding = TagSyncWorksReq['bindings'][number];
