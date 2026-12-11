import { createTransport } from 'nodemailer';

import type { AppConfig } from '#infra/config/env.schema.ts';

import type { MailMessage } from './mail.service.ts';
import { smtpSendError } from './smtp-error.helper.ts';

export const sendSmtpMail = async (
  mail: AppConfig['mail'],
  message: MailMessage,
): Promise<void> => {
  const transport = createTransport({
    host: mail.host,
    port: mail.port,
    secure: mail.port === 465,
    requireTLS: mail.port !== 465,
    auth: { user: mail.user, pass: mail.password },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  const result = await transport
    .sendMail({ ...message, from: mail.from })
    .catch((error: unknown) => {
      throw smtpSendError(error);
    });
  if (!result.accepted.includes(message.to)) {
    throw new Error('SMTP 服务未接受收件地址');
  }
};
