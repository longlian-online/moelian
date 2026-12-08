import { z } from 'zod';

import { TagKindSchema } from './enums.ts';

export const MAX_INT32 = 2_147_483_647;
export const POSITIVE_INT_PATTERN = /^[1-9]\d*$/;

export const parsePositiveInt32 = (raw: string): number | null => {
  if (!POSITIVE_INT_PATTERN.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= MAX_INT32 ? parsed : null;
};

export const PositiveIntIdSchema = z.number().int().min(1).max(MAX_INT32);

export const createPositiveIntParamSchema = (max = MAX_INT32) => {
  const intSchema = z.number().int().min(1).max(max);

  return z.union([
    intSchema,
    z.string().regex(POSITIVE_INT_PATTERN, '必须为正整数').transform(Number).pipe(intSchema),
  ]);
};

export const PositiveIntIdParamSchema = createPositiveIntParamSchema(MAX_INT32);

export const QueryStringArraySchema = z.union([
  z.array(z.string()),
  z.string().transform((value) => [value]),
]);

export const QueryPositiveIntArraySchema = z.union([
  z.array(PositiveIntIdParamSchema),
  PositiveIntIdParamSchema.transform((value) => [value]),
]);

export const QueryBooleanSchema = z.union([
  z.boolean(),
  z.enum(['true', 'false']).transform((value) => value === 'true'),
]);

export const WorkTagBadgeSchema = z.object({
  id: PositiveIntIdSchema,
  name: z.string(),
  kind: TagKindSchema,
});
export type WorkTagBadge = z.infer<typeof WorkTagBadgeSchema>;

export const UsernameSchema = z
  .string()
  .min(6, '用户名不能少于6个字符')
  .max(18, '用户名不能多于18个字符')
  .regex(/^[a-z_]+$/i, '用户名只能包含字母和下划线（_），不能包含其他字符');

export const PasswordSchema = z
  .string()
  .min(6, '密码不能少于6个字符')
  .max(18, '密码不能多于18个字符')
  .regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, '密码必须包含大小写字母和数字')
  .regex(/^[a-z0-9.]+$/i, '密码只能包含字母、数字和点号（.），不能包含其他特殊字符');
