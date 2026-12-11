import { DAY_MS } from '@moelian/contracts/common';

export const READER_SESSION_TTL_MS = 7 * DAY_MS;
export const READER_COOKIE_NAME = 'moelian_reader';
export const READER_COOKIE_PATH = '/reader';
export const READER_CODE_TTL_MS = 10 * 60_000;
export const READER_CODE_CLAIM_TTL_MS = 30_000;
export const READER_CODE_COOLDOWN_SECONDS = 60;
export const READER_CODE_MAX_ATTEMPTS = 5;
export const READER_PROFILE_SELECT = { id: true, username: true } as const;
