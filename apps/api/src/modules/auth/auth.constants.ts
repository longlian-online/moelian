import { DAY_MS } from '@moelian/contracts/common';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_MS = 7 * DAY_MS;
export const REFRESH_TOKEN_TTL_SECONDS = REFRESH_TOKEN_TTL_MS / 1000;
export const REFRESH_COOKIE_NAME = 'moelian_refresh';
export const REFRESH_COOKIE_PATH = '/auth';
