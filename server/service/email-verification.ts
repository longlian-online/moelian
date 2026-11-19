import { createHmac, randomInt, randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import * as dao from '~/server/repository/email-verification';
import { findReaderLoginStatusByEmail, findReaderByEmail } from '~/server/repository/reader';
import type { EmailCodePurpose } from '~/server/repository/email-verification';
import { EMAIL_CODE_RATE_LIMITED, REGISTER_EMAIL_TAKEN, LOGIN_EMAIL_NOT_REGISTERED, READER_ACCOUNT_UNAVAILABLE, LOGIN_SERVICE_UNAVAILABLE, EMAIL_SERVER_TIMEOUT, EMAIL_SEND_FAILED, EMAIL_CODE_SAVE_FAILED } from '~/server/types/business_exception';
import logger from '~/server/lib/winston';
import { commitEmailCode, releaseEmailCode, reserveEmailCode, type EmailCodeRateLimitConfig } from '~/server/service/email-code-rate-limit';

const smtpErrorCodes = new Set(['EAUTH', 'ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'ECONNRESET', 'EENVELOPE', 'EMESSAGE']);

function safeSmtpErrorCode(error: unknown): string {
  if (!error || typeof error !== 'object' || !('code' in error)) return 'UNKNOWN';
  const code = error.code;
  return typeof code === 'string' && smtpErrorCodes.has(code) ? code : 'UNKNOWN';
}

export type EmailConfig = {
  smtp: { host: string; port: number; secure: boolean; user: string; password: string; from: string };
  emailCodeSecret: string;
  rateLimit: EmailCodeRateLimitConfig;
};

export async function sendRegisterCode(email: string, config: EmailConfig): Promise<void> {
  return sendEmailCode(email, config, 'register');
}

export async function sendLoginCode(email: string, config: EmailConfig): Promise<void> {
  return sendEmailCode(email, config, 'login');
}

async function sendEmailCode(email: string, config: EmailConfig, purpose: EmailCodePurpose): Promise<void> {
  const { smtp, emailCodeSecret } = config;
  if (!smtp.host || !Number.isInteger(smtp.port) || smtp.port < 1 || smtp.port > 65535 ||
      !smtp.user || !smtp.password || !smtp.from || !emailCodeSecret || emailCodeSecret.length < 32) {
    throw new LOGIN_SERVICE_UNAVAILABLE();
  }

  if (purpose === 'register') {
    const reader = await findReaderByEmail(email).catch(() => { throw new LOGIN_SERVICE_UNAVAILABLE(); });
    if (reader) throw new REGISTER_EMAIL_TAKEN();
  } else {
    const reader = await findReaderLoginStatusByEmail(email).catch(() => { throw new LOGIN_SERVICE_UNAVAILABLE(); });
    if (!reader) throw new LOGIN_EMAIL_NOT_REGISTERED();
    if (reader.status !== 'Enable' || reader.deleted_at) {
      throw new READER_ACCOUNT_UNAVAILABLE();
    }
  }

  const token = randomUUID();
  const reservation = await reserveEmailCode(purpose, email, token, config.rateLimit)
    .catch(() => { throw new LOGIN_SERVICE_UNAVAILABLE(); });
  if (reservation !== 'reserved') throw new EMAIL_CODE_RATE_LIMITED();

  const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
  const hash = createHmac('sha256', emailCodeSecret).update(`${purpose}:${email}:${code}`).digest('hex');
  let stage: 'verify' | 'send' | 'save' | 'commit' = 'verify';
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
    const action = purpose === 'register' ? '注册' : '登录';
    const ttlSeconds = config.rateLimit.codeTtlSeconds;
    const validity = ttlSeconds % 60 === 0 ? `${ttlSeconds / 60} 分钟` : `${ttlSeconds} 秒`;
    await transport.sendMail({
      from: { name: 'moelian', address: smtp.from },
      to: email,
      subject: `moelian ${action}验证码`,
      text: `您的${action}验证码是 ${code}，${validity}内有效。请勿将验证码提供给他人。若非本人操作，请忽略此邮件。`,
      html: `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body bgcolor="#fffaf1" style="margin:0;padding:0;background:#fffaf1;font-family:Arial,'Microsoft YaHei',sans-serif;color:#40362f;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#fffaf1" style="width:100%;background:#fffaf1;">
<tr><td align="center" style="padding:40px 20px;">
<table role="presentation" width="480" cellpadding="0" cellspacing="0" border="0" bgcolor="#fffaf1" style="width:100%;max-width:480px;background:#fffaf1;">
<tr><td align="center" style="padding:0 12px;text-align:center;">
<img src="https://loc-1308050490.cos.ap-guangzhou.myqcloud.com/Public/moelian-logo.png" alt="moelian" width="240" height="80" style="display:block;width:240px;max-width:100%;height:auto;margin:0 auto 32px;">
<h1 style="margin:0 0 24px;font-size:22px;">${action}验证码</h1>
<p style="margin:0 0 24px;font-size:36px;font-weight:bold;letter-spacing:8px;">${code}</p>
<p style="margin:0 0 12px;font-size:15px;line-height:1.7;">请在 ${validity}内使用此验证码。</p>
<p style="margin:0;font-size:13px;line-height:1.8;color:#71665d;">请勿将验证码提供给他人。<br>若非本人操作，请忽略此邮件。</p>
<img src="https://loc-1308050490.cos.ap-guangzhou.myqcloud.com/Public/novel-share-yuri-hands.png" alt="" width="360" style="display:block;width:360px;max-width:100%;height:auto;margin:32px auto 0;">
</td></tr></table>
</td></tr></table></body></html>`,
    });
    stage = 'save';
    if (!await dao.completeRegisterCode(email, token, hash, new Date(), purpose, config.rateLimit.codeTtlSeconds)) {
      throw new Error('验证码已发送，但无法确认入库；请稍后重试');
    }
    stage = 'commit';
    await commitEmailCode(purpose, email, token, config.rateLimit);
  } catch (error) {
    // 只记受控类别；不传入原始错误或用户输入，避免日志泄露邮箱与 SMTP 凭据。
    logger.warn('邮箱验证码发送流程失败', {
      purpose,
      stage,
      code: stage === 'save' ? 'SAVE_FAILED' : stage === 'commit' ? 'REDIS_FAILED' : safeSmtpErrorCode(error),
    });
    try {
      await releaseEmailCode(purpose, email, token, config.rateLimit);
    } catch {
      throw new LOGIN_SERVICE_UNAVAILABLE();
    }
    if (stage === 'commit') throw new LOGIN_SERVICE_UNAVAILABLE();
    if (stage === 'save') throw new EMAIL_CODE_SAVE_FAILED();
    if (safeSmtpErrorCode(error) === 'ETIMEDOUT') throw new EMAIL_SERVER_TIMEOUT();
    throw new EMAIL_SEND_FAILED();
  }
}
