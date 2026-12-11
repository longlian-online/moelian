import {
  ReaderEmailSchema,
  ReaderRegistrationConflictsSchema,
  ReaderUsernameSchema,
} from '@moelian/contracts/reader';
import type { ReaderRegisterBody } from '@moelian/contracts/reader';

const CHECK_DELAY_MS = 500;

export const useReaderRegistrationChecks = (
  fields: Pick<ReaderRegisterBody, 'email' | 'username'>,
  checkRegistration: ReturnType<typeof useReaderApi>['checkRegistration'],
) => {
  const conflicts = reactive({ email: false, username: false });

  const watchField = (field: keyof typeof fields) => {
    const schema = field === 'email' ? ReaderEmailSchema : ReaderUsernameSchema;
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
            const result = await checkRegistration({ body }, { signal: controller.signal });
            if (!controller.signal.aborted && result[field]) conflicts[field] = true;
          } catch {
            // pass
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
  watchField('username');

  const applyConflict = (error: unknown): boolean => {
    if (
      extractOrpcErrorCode(error) !== 'READER_ACCOUNT_CONFLICT' ||
      typeof error !== 'object' ||
      error === null ||
      !('data' in error)
    ) {
      return false;
    }
    const parsed = ReaderRegistrationConflictsSchema.safeParse(error.data);
    if (!parsed.success) return false;
    conflicts.email ||= parsed.data.email;
    conflicts.username ||= parsed.data.username;
    return parsed.data.email || parsed.data.username;
  };

  return { conflicts, applyConflict };
};
