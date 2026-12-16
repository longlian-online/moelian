import { ORPCError } from '@orpc/client';

import { APP_ERROR_MESSAGES } from '@moelian/contracts/common';
import type { AppErrorCode } from '@moelian/contracts/common';
import type { UserProfile } from '@moelian/contracts/user';
import {
  extractOrpcErrorCode,
  extractRetryAfterSeconds,
  formatRetryAfterMessage,
} from '~/composables/usePublicApi';

const isKnownAppErrorCode = (code: string): code is AppErrorCode =>
  Object.hasOwn(APP_ERROR_MESSAGES, code);

export const resolveUserErrorMessage = (
  error: unknown,
  fallback = '操作失败，请稍后重试。',
): string => {
  const code = extractOrpcErrorCode(error);
  if (code === 'TOO_MANY_REQUESTS') {
    return formatRetryAfterMessage(extractRetryAfterSeconds(error));
  }
  if (error instanceof ORPCError && error.defined && error.message.trim().length > 0) {
    return error.message;
  }
  if (code && isKnownAppErrorCode(code)) {
    return APP_ERROR_MESSAGES[code];
  }
  return fallback;
};

const GRAPHEME_SEGMENTER = new Intl.Segmenter('zh', { granularity: 'grapheme' });

export const getAccountAvatarInitial = (
  profile: Pick<UserProfile, 'nickname' | 'username'>,
): string => {
  const display = profile.nickname.trim() || profile.username.trim();
  const firstSegment = GRAPHEME_SEGMENTER.segment(display)[Symbol.iterator]().next().value?.segment;
  return firstSegment ? firstSegment.toUpperCase() : '?';
};
