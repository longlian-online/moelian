import type { MailMessage } from '#infra/mail/mail.service.ts';

export const createReaderCodeMail = (email: string, code: string): MailMessage => ({
  to: email,
  subject: 'moelian 注册验证码',
  text: `你的 moelian 注册验证码是 ${code}，10 分钟内有效。请勿将验证码告诉他人。如果不是你发起的注册，请忽略此邮件。`,
});
