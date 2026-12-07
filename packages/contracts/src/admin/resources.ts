import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import {
  AdminResourceUploadTypeSchema,
  PositiveIntIdSchema,
  SINGLE_ASSET_ALLOWED_EXTS,
  UPLOAD_LIMITS,
} from '../common/index.ts';

export const ADMIN_RESOURCE_ALLOWED_EXTS = SINGLE_ASSET_ALLOWED_EXTS;
export const ADMIN_RESOURCE_MAX_BYTES = UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES;

export const AdminResourceCreateBodySchema = z.object({
  type: AdminResourceUploadTypeSchema,
  ext: z
    .string()
    .trim()
    .transform((value) => value.toLowerCase())
    .pipe(z.enum(ADMIN_RESOURCE_ALLOWED_EXTS)),
  size: z
    .number()
    .int()
    .positive('文件大小必须大于 0')
    .max(ADMIN_RESOURCE_MAX_BYTES, '图片不能超过 10MB'),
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
