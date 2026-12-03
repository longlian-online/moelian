import bcrypt from 'bcrypt';

import * as dao from '#server/repository/user';
import { USER_DISABLE, USERNAME_OR_PASSWORD_ERROR } from '#server/types/business_exception';
import { Status } from '@moelian/db';

import { ResourceType } from '../lib/prisma';
import { getResourceURL } from './resource';

export const login = async (data: { username: string; password: string; cosBaseUrl: string }) => {
  const user = await dao.findUserByUsernameWithAvatar(data.username);
  if (!user) {
    throw new USERNAME_OR_PASSWORD_ERROR();
  }

  const matched = bcrypt.compareSync(data.password, user.password);
  if (!matched) {
    throw new USERNAME_OR_PASSWORD_ERROR();
  }

  if (user.status === Status.Disable) {
    throw new USER_DISABLE();
  }

  return {
    id: user.id,
    nickname: user.nickname,
    avatar: getResourceURL(user.Avatar, data.cosBaseUrl, ResourceType.Avatar),
    role: user.role,
  };
};
