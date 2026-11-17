import { z } from 'zod';
import { PageRequestSchema } from '#shared/dto';

export const TagAdminListReq = PageRequestSchema.extend({
	id: z.coerce.number().optional(),
	content: z.string().optional(),
});

export const TagSaveReq = z.object({
	content: z.string().min(1, '标签名称不能为空'),
	cover_id: z.coerce.number().positive('封面图资源ID必须为正整数').optional(),
});

export const TagUpdateReq = TagSaveReq.extend({
	id: z.coerce.number().positive('标签ID必须为正整数'),
});

export const TagDeleteReq = z.object({
	id: z.coerce.number().positive('标签ID必须为正整数'),
});

export const TagBindWorksReq = z.object({
	work_ids: z
		.array(z.coerce.number().int().positive('作品ID必须为正整数'))
		.min(1, '请至少选择一个作品')
		.max(500, '一次最多绑定 500 个作品'),
});
export type TagBindWorksReq = z.infer<typeof TagBindWorksReq>;

export const TagUnbindWorksReq = TagBindWorksReq;
export type TagUnbindWorksReq = z.infer<typeof TagUnbindWorksReq>;
