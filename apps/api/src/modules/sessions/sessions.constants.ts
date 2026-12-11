import { DAY_MS } from '@moelian/contracts/common';

export const USER_SESSION_TTL_MS = 7 * DAY_MS;
export const USER_SESSION_REFRESH_THRESHOLD_MS = USER_SESSION_TTL_MS / 2;
export const USER_SESSION_RETENTION_MS = 7 * DAY_MS;
