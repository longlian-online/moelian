import { z } from 'zod';

import { PositiveIntIdParamSchema } from '@moelian/contracts/common';

// 宽容接收 TanStack Router JSON-first 解析出的 number/boolean（如 ?q=123 / ?q=true），拒绝 null 与对象。
export const createOptionalQueryTextSchema = (target: z.ZodOptional<z.ZodString>) =>
  z
    .union([z.string(), z.number(), z.boolean()])
    .optional()
    .transform((value) => {
      if (value === undefined) {
        return undefined;
      }
      const trimmed = String(value).trim();
      return trimmed.length > 0 ? trimmed : undefined;
    })
    .pipe(target)
    .catch(undefined);

export const createPageSearchSchema = () => PositiveIntIdParamSchema.default(1).catch(1);
