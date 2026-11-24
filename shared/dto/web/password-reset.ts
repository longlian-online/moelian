import { z } from 'zod';
import { SendLoginCodeReq } from './email-login';
import { RegisterCredentialRes, RegisterReq, VerifyRegisterEmailReq } from './register';

export const SendResetCodeReq = SendLoginCodeReq;
export const VerifyResetEmailReq = VerifyRegisterEmailReq;
export type VerifyResetEmailReq = z.infer<typeof VerifyResetEmailReq>;
export const ResetCredentialRes = RegisterCredentialRes;
export const ResetPasswordReq = z.object({
  email: SendResetCodeReq.shape.email,
  credential: ResetCredentialRes.shape.credential,
  password: RegisterReq.shape.password,
});
export type ResetPasswordReq = z.infer<typeof ResetPasswordReq>;
export const ResetPasswordRes = z.object({ readerId: z.number().int().positive() });
