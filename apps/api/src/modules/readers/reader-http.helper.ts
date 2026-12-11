import type { CookieSerializeOptions } from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';

import { AppError } from '#infra/errors/app-error.ts';

import { READER_COOKIE_PATH } from './readers.constants.ts';

export const assertReaderOrigin = (
  origin: string | undefined,
  allowedOrigins: ReadonlyArray<string>,
): void => {
  if (typeof origin !== 'string' || !allowedOrigins.includes(origin)) {
    throw new AppError('FORBIDDEN', '请求来源不受信任，请从本站页面重试');
  }
};

export const readerCookieOptions = (
  req: Pick<NodeRequest, 'secure' | 'protocol'>,
  isProduction: boolean,
): CookieSerializeOptions => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: isProduction || req.secure || req.protocol === 'https',
  path: READER_COOKIE_PATH,
});
