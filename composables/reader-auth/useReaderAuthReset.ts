import { computed, ref, type Ref } from 'vue';
import { ResetCredentialRes, ResetPasswordReq, ResetPasswordRes, VerifyResetEmailReq } from '~/shared/dto/web/password-reset';
import type { ReaderAuthContext } from './useReaderAuthRequest';

type ResetCredential = { email: string; credential: string; expiresAt: number };

function resetBody(credential: Ref<ResetCredential | null>, input: object, confirmation: string) {
  if (!credential.value || credential.value.expiresAt <= Date.now()) {
    credential.value = null;
    throw new Error('邮箱验证已过期，请重新验证');
  }
  const body = ResetPasswordReq.parse({ ...input, email: credential.value.email, credential: credential.value.credential });
  if (body.password !== confirmation) throw new Error('两次输入的密码不一致');
  return body;
}

export function useReaderAuthReset(auth: ReaderAuthContext, now: Ref<number>, invalidateReader: (id: number) => void) {
  const credential = ref<ResetCredential | null>(null);
  const clearReset = () => { credential.value = null; };
  const resetVerified = computed(() => Boolean(credential.value && credential.value.expiresAt > now.value));

  function verifyResetEmail(input: object) {
    return auth.run(async () => {
      clearReset();
      const body = VerifyResetEmailReq.parse(input);
      const result = ResetCredentialRes.parse(await auth.call('/api/web/password-reset/verify', { method: 'POST', body }));
      credential.value = { email: body.email, credential: result.credential, expiresAt: Date.now() + result.expiresIn * 1000 };
    });
  }
  function resetPassword(input: object, confirmation: string) {
    return auth.run(async () => {
      const body = resetBody(credential, input, confirmation);
      const result = ResetPasswordRes.parse(await auth.call('/api/web/password-reset', { method: 'POST', body }));
      invalidateReader(result.readerId);
      clearReset();
    });
  }
  return { resetVerified, verifyResetEmail, resetPassword, clearReset };
}
