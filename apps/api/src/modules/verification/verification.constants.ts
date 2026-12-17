export type VerificationPurpose = 'register' | 'reset_password';

export const VERIFICATION_CODE_LENGTH = 6;
export const VERIFICATION_CODE_TTL_SECONDS = 10 * 60;
export const VERIFICATION_RESEND_COOLDOWN_SECONDS = 60;
export const VERIFICATION_MAX_ATTEMPTS = 5;

export const VERIFICATION_EMAIL_DAILY_LIMIT = 8;
export const VERIFICATION_EMAIL_DAILY_WINDOW_SECONDS = 24 * 60 * 60;

export const VERIFICATION_GLOBAL_HOURLY_LIMIT = 200;
export const VERIFICATION_GLOBAL_HOURLY_WINDOW_SECONDS = 60 * 60;

export const VERIFICATION_GLOBAL_DAILY_LIMIT = 400;
// 按北京时间自然日分桶 Key，25 小时 TTL 仅用于次日零点切桶后的自动过期回收。
export const VERIFICATION_GLOBAL_DAILY_WINDOW_SECONDS = 25 * 60 * 60;
