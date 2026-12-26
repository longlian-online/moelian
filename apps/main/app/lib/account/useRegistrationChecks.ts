import { onWatcherCleanup, reactive, watch } from 'vue';

import { UserEmailSchema, UserRegistrationConflictsSchema } from '@moelian/contracts/user';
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
  fields: Pick<UserRegisterBody, 'email'>,
  checkRegistration: CheckRegistrationFn,
) => {
  const conflicts = reactive({ email: false });

  watch(
    () => fields.email,
    (value) => {
      conflicts.email = false;
      const parsed = UserEmailSchema.safeParse(value);
      if (!parsed.success) return;

      const controller = new AbortController();
      const runCheck = async () => {
        try {
          const result = await checkRegistration(
            { email: parsed.data },
            { signal: controller.signal },
          );
          if (!controller.signal.aborted && result.email) {
            conflicts.email = true;
          }
        } catch {
          // 查重仅作实时提示，网络抖动不阻断提交。
        }
      };
      const timer = setTimeout(() => void runCheck(), CHECK_DELAY_MS);
      onWatcherCleanup(() => {
        clearTimeout(timer);
        controller.abort();
      });
    },
  );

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
    return parsed.data.email;
  };

  return { conflicts, applyConflict };
};
