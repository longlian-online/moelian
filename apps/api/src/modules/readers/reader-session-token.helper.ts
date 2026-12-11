import { createHash } from 'node:crypto';

const TOKEN_PATTERN = /^[\w-]{43}$/;

export const isReaderToken = (token: string | undefined): token is string =>
  token !== undefined && TOKEN_PATTERN.test(token);

export const hashReaderToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');
