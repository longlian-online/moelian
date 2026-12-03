import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import { PositiveIntIdSchema, ResourceTypeSchema } from '../common/index.ts';

export const AdminResourceCreateBodySchema = z.object({
  type: ResourceTypeSchema,
  ext: z.string().trim().min(1, '扩展名不能为空').max(16, '扩展名最多16个字符'),
  size: z.number().int().nonnegative(),
});
export type AdminResourceCreateBody = z.infer<typeof AdminResourceCreateBodySchema>;

export const AdminResourceCreateOutputSchema = z.object({
  id: PositiveIntIdSchema,
  url: z.string().min(1),
});
export type AdminResourceCreateOutput = z.infer<typeof AdminResourceCreateOutputSchema>;

const create = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/resources',
      inputStructure: 'detailed',
      successStatus: 201,
      summary: '创建资源记录并获取预签名直传链接',
      tags: ['Admin / Resources'],
    }),
  )
  .input(
    z.object({
      body: AdminResourceCreateBodySchema,
    }),
  )
  .output(AdminResourceCreateOutputSchema);

export const adminResourcesContract = {
  create,
};
