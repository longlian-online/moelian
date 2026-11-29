import { z } from 'zod';

import { Role, Status } from '~~/generated/prisma/browser';
import type { User } from '~~/generated/prisma/browser';

import { PageRequestSchema, PasswordSchema, UsernameSchema } from '../';

export const CreateUserReq = z.object({
  username: UsernameSchema,
  role: z.enum(Role),
});

export interface CreateUserRes {
  username: string;
  nickname: string;
  password: string;
}

export const UserAdminListReq = z.strictObject({
  nickname: z.string().optional(),
  username: z.string().optional(),
  role: z.enum(Role).optional(),
  status: z.enum(Status).optional(),
  id: z.coerce.number().min(1).optional(),
  ...PageRequestSchema.shape,
});
export type UserAdminListReq = z.infer<typeof UserAdminListReq>;

export type UserAdminListItem = Omit<
  User,
  'updated_at' | 'deleted_at' | 'password' | 'avatar_id'
> & { avatar: string };
export interface UserAdminListRes {
  list: Array<UserAdminListItem>;
  total: number;
}

export interface ResetPasswordRes {
  newPassword: string;
}

export const UpdateUserStatusReq = z.object({
  status: z.enum(Status),
});

export const UpdatePasswordReq = z.object({
  newPassword: PasswordSchema,
});
export type UpdatePasswordReq = z.infer<typeof UpdatePasswordReq>;
