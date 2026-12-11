import { DAY_MS } from '@moelian/contracts/common';

export const USER_SESSION_TTL_MS = 7 * DAY_MS;
export const USER_SESSION_RETENTION_MS = 7 * DAY_MS;
export const USER_CODE_TTL_MS = 10 * 60_000;
export const USER_CODE_COOLDOWN_SECONDS = 60;
export const USER_CODE_MAX_ATTEMPTS = 5;
export const USER_PROFILE_SELECT = { id: true, username: true } as const;
