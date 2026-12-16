import { DAY_MS } from '@moelian/contracts/common';

const USER_SESSION_TTL_DAYS = 7;
export const USER_SESSION_TTL_MS = USER_SESSION_TTL_DAYS * DAY_MS;
export const USER_SESSION_TTL_SECONDS = Math.floor(USER_SESSION_TTL_MS / 1000);
export const USER_SESSION_RENEW_THRESHOLD_MS = Math.floor(USER_SESSION_TTL_MS / 2);
export const USER_SESSION_MAX_LIFETIME_MS = 30 * DAY_MS;
export const USER_SESSION_RETENTION_MS = 7 * DAY_MS;
export const USER_SESSION_MAX_ACTIVE_PER_USER = 20;
export const USER_SESSION_TOKEN_BYTES = 48;
