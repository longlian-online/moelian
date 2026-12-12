import type { SendMailOptions } from 'nodemailer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { parseEnv } from '#infra/config/env.schema.ts';
import { MailService } from '#infra/mail/mail.service.ts';

const { sendMail } = vi.hoisted(() => ({
  sendMail: vi.fn<(options: SendMailOptions) => Promise<{ accepted: Array<string> }>>(),
}));
vi.mock('nodemailer', () => ({ createTransport: () => ({ sendMail }) }));

const smtpConfig = new AppConfigService(
  parseEnv({
    NODE_ENV: 'test',
    JWT_SECRET: 'verification-mail-test-secret-long-enough',
    DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/moelian_api_test',
    MAIL_DRIVER: 'smtp',
    SMTP_HOST: 'smtp.example.com',
    SMTP_PORT: '465',
    SMTP_USER: 'sender@example.com',
    SMTP_PASSWORD: 'local-test-only',
    MAIL_FROM: 'sender@example.com',
  }),
);
const message = {
  to: 'reader@example.com',
  subject: 'Verification',
  text: 'Test message',
  html: '<p>Test message</p>',
};

describe('MailService SMTP', () => {
  beforeEach(() => sendMail.mockReset());

  it('只有邮件服务接受目标收件人时才返回 SMTP 成功', async () => {
    const mail = new MailService(smtpConfig);
    sendMail.mockResolvedValueOnce({ accepted: [] });
    sendMail.mockResolvedValueOnce({ accepted: ['another@example.com'] });
    sendMail.mockResolvedValueOnce({ accepted: [message.to] });

    await expect(mail.send(message)).rejects.toThrow('SMTP 服务未接受收件地址');
    await expect(mail.send(message)).rejects.toThrow('SMTP 服务未接受收件地址');
    await expect(mail.send(message)).resolves.toBe('smtp');
    expect(sendMail).toHaveBeenLastCalledWith({ ...message, from: smtpConfig.mail.from });
  });

  it('SMTP 失败时保留可查的错误码，不传播原始错误中的邮箱信息', async () => {
    const error = Object.assign(new Error('Rejected reader@example.com'), { code: 'EAUTH' });
    sendMail.mockRejectedValueOnce(error);
    const rejected = new MailService(smtpConfig).send(message);
    await expect(rejected).rejects.toThrow('SMTP 邮件发送失败（EAUTH）');
    await expect(rejected).rejects.not.toHaveProperty('cause');
  });
});
