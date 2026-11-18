import { createHmac, randomInt, randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import * as dao from '~/server/repository/email-verification';
import { findUserByEmail } from '~/server/repository/user';
import { EMAIL_CODE_RATE_LIMITED } from '~/server/types/business_exception';
import logger from '~/server/lib/winston';

const smtpErrorCodes = new Set(['EAUTH', 'ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'ECONNRESET', 'EENVELOPE', 'EMESSAGE']);

function safeSmtpErrorCode(error: unknown): string {
  if (!error || typeof error !== 'object' || !('code' in error)) return 'UNKNOWN';
  const code = error.code;
  return typeof code === 'string' && smtpErrorCodes.has(code) ? code : 'UNKNOWN';
}

export type EmailConfig = {
  smtp: { host: string; port: number; secure: boolean; user: string; password: string; from: string };
  emailCodeSecret: string;
};

export async function sendRegisterCode(email: string, config: EmailConfig): Promise<void> {
  const { smtp, emailCodeSecret } = config;
  if (!smtp.host || !Number.isInteger(smtp.port) || smtp.port < 1 || smtp.port > 65535 ||
      !smtp.user || !smtp.password || !smtp.from || !emailCodeSecret || emailCodeSecret.length < 32) {
    throw new Error('邮箱验证码服务尚未配置');
  }

  // 不向已注册邮箱发送验证码；接口对这两种情况返回相同的公开响应。
  if (await findUserByEmail(email)) return;

  const token = randomUUID();
  if (!await dao.reserveRegisterCode(email, token, new Date())) {
    throw new EMAIL_CODE_RATE_LIMITED();
  }

  const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
  const hash = createHmac('sha256', emailCodeSecret).update(`register:${email}:${code}`).digest('hex');
  let stage: 'verify' | 'send' | 'save' = 'verify';
  try {
    const transport = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: { user: smtp.user, pass: smtp.password },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 10_000,
    });
    await transport.verify();
    stage = 'send';
    await transport.sendMail({
      from: smtp.from,
      to: email,
      subject: 'moelian 注册验证码',
      text: `您的注册验证码是 ${code}，10 分钟内有效。若非本人操作，请忽略此邮件。`,
    });
    stage = 'save';
    if (!await dao.completeRegisterCode(email, token, hash, new Date())) {
      throw new Error('验证码已发送，但无法确认入库；请稍后重试');
    }
  } catch (error) {
    // 只记受控类别；不传入原始错误或用户输入，避免日志泄露邮箱与 SMTP 凭据。
    logger.warn('注册验证码发送流程失败', {
      stage,
      code: stage === 'save' ? 'SAVE_FAILED' : safeSmtpErrorCode(error),
    });
    await dao.releaseRegisterCode(email, token).catch(() => {});
    throw new Error('验证码发送失败，请稍后再试');
  }
}
