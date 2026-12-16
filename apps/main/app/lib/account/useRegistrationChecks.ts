import { reactive, watch } from 'vue';

import {
  UserEmailSchema,
  UserRegistrationConflictsSchema,
  UserUsernameSchema,
} from '@moelian/contracts/user';
import type {
  UserCheckRegistrationBody,
  UserRegisterBody,
  UserRegistrationConflicts,
} from '@moelian/contracts/user';
import { extractOrpcErrorCode } from '~/utils/orpcError';

const CHECK_DELAY_MS = 500;

type CheckRegistrationFn = (
  body: UserCheckRegistrationBody,
  options?: { signal?: AbortSignal },
) => Promise<UserRegistrationConflicts>;

export const useRegistrationChecks = (
  fields: Pick<UserRegisterBody, 'email'> & { username?: string },
  checkRegistration: CheckRegistrationFn,
) => {
  const conflicts = reactive({ email: false, username: false });

  const watchField = (field: keyof typeof fields) => {
    const schema = field === 'email' ? UserEmailSchema : UserUsernameSchema;
    watch(
      () => fields[field],
      (value, _, onCleanup) => {
        conflicts[field] = false;
        const parsed = schema.safeParse(value);
        if (!parsed.success) return;

        const controller = new AbortController();
        const body = field === 'email' ? { email: parsed.data } : { username: parsed.data };
        const runCheck = async () => {
          try {
            const result = await checkRegistration(body, { signal: controller.signal });
            if (!controller.signal.aborted && result[field]) {
              conflicts[field] = true;
            }
          } catch {
            // 查重仅作实时提示，网络抖动不阻断提交。
          }
        };
        const timer = setTimeout(() => void runCheck(), CHECK_DELAY_MS);
        onCleanup(() => {
          clearTimeout(timer);
          controller.abort();
        });
      },
    );
  };

  watchField('email');
  if (fields.username !== undefined) {
    watchField('username');
  }

  const applyConflict = (error: unknown): boolean => {
    if (
      extractOrpcErrorCode(error) !== 'USER_ACCOUNT_CONFLICT' ||
      typeof error !== 'object' ||
      error === null ||
      !('data' in error)
    ) {
      return false;
    }
    const parsed = UserRegistrationConflictsSchema.safeParse(error.data);
    if (!parsed.success) return false;
    conflicts.email ||= parsed.data.email;
    conflicts.username ||= parsed.data.username;
    return parsed.data.email || parsed.data.username;
  };

  return { conflicts, applyConflict };
};
