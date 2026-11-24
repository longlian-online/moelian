import { createHmac, randomInt, randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { reserveEmailVerificationCode, saveEmailVerificationCode, releaseEmailVerificationCode } from '~/server/repository/email-verification';
import { buildEmailCodeMessage } from '~/server/service/email-code-message';
import { findReaderLoginStatusByEmail, findReaderByEmail } from '~/server/repository/reader';
import type { EmailCodePurpose } from '~/server/repository/email-verification';
import { EMAIL_CODE_RATE_LIMITED, REGISTER_EMAIL_TAKEN, LOGIN_EMAIL_NOT_REGISTERED, READER_ACCOUNT_UNAVAILABLE, LOGIN_SERVICE_UNAVAILABLE, EMAIL_SERVER_TIMEOUT, EMAIL_SEND_FAILED, EMAIL_CODE_SAVE_FAILED } from '~/server/types/business_exception';
import logger from '~/server/lib/winston';
import { commitEmailCode, releaseEmailCode, reserveEmailCode, emailCodeReservationTtlSeconds, type EmailCodeRateLimitConfig } from '~/server/service/email-code-rate-limit';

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

export async function sendResetCode(email: string, config: EmailConfig): Promise<void> {
  return sendEmailCode(email, config, 'reset');
}

function validateEmailConfig({ smtp, emailCodeSecret }: EmailConfig) {
  if (!smtp.host || !Number.isInteger(smtp.port) || smtp.port < 1 || smtp.port > 65535 ||
      !smtp.user || !smtp.password || !smtp.from || !emailCodeSecret || emailCodeSecret.length < 32) {
    throw new LOGIN_SERVICE_UNAVAILABLE();
  }

}

async function checkRecipient(email: string, purpose: EmailCodePurpose) {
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

}

function createEmailTransport(smtp: EmailConfig['smtp']) {
  return nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: { user: smtp.user, pass: smtp.password },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 10_000,
  });
}

type SendStage = 'reserve' | 'verify' | 'send' | 'save' | 'commit';

async function sendEmailCode(email: string, config: EmailConfig, purpose: EmailCodePurpose): Promise<void> {
  validateEmailConfig(config);
  await checkRecipient(email, purpose);
  const token = randomUUID();
  // 先取得数据库预留，后续写码必须仍持有这个 token。
  const reserved = await reserveEmailVerificationCode(email, token, purpose, emailCodeReservationTtlSeconds)
    .catch(() => { throw new LOGIN_SERVICE_UNAVAILABLE(); });
  if (!reserved) throw new EMAIL_CODE_RATE_LIMITED();

  const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
  const hash = createHmac('sha256', config.emailCodeSecret).update(`${purpose}:${email}:${code}`).digest('hex');
  let stage: SendStage = 'reserve';
  try {
    const reservation = await reserveEmailCode(purpose, email, token, config.rateLimit);
    if (reservation !== 'reserved') throw new EMAIL_CODE_RATE_LIMITED();
    stage = 'verify';
    const transport = createEmailTransport(config.smtp);
    await transport.verify();
    stage = 'send';
    const ttlSeconds = config.rateLimit.codeTtlSeconds;
    await transport.sendMail(buildEmailCodeMessage(config.smtp.from, email, purpose, code, ttlSeconds));
    stage = 'save';
    if (!await saveEmailVerificationCode(email, token, hash, purpose, config.rateLimit.codeTtlSeconds)) {
      throw new Error('验证码已发送，但无法确认入库；请稍后重试');
    }
    stage = 'commit';
    await commitEmailCode(purpose, email, token, config.rateLimit);
  } catch (error) {
    await handleSendFailure(stage, error, purpose, email, token, config.rateLimit);
  }
}

async function handleSendFailure(stage: SendStage, error: unknown, purpose: EmailCodePurpose,
  email: string, token: string, rateLimit: EmailCodeRateLimitConfig): Promise<never> {
  // 只记受控类别；不传入原始错误或用户输入，避免日志泄露邮箱与 SMTP 凭据。
  logger.warn('邮箱验证码发送流程失败', {
    purpose,
    stage,
    code: stage === 'reserve' ? 'RESERVATION_FAILED' : stage === 'save' ? 'SAVE_FAILED' : stage === 'commit' ? 'REDIS_FAILED' : safeSmtpErrorCode(error),
  });
  // 两边都尝试清理，且只释放自己的 token，避免一个连接故障跳过另一边。
  const cleanup = await Promise.allSettled([
    releaseEmailVerificationCode(email, token, purpose),
    releaseEmailCode(purpose, email, token, rateLimit),
  ]);
  if (cleanup.some(result => result.status === 'rejected')) throw new LOGIN_SERVICE_UNAVAILABLE();
  if (stage === 'reserve' && error instanceof EMAIL_CODE_RATE_LIMITED) throw error;
  if (stage === 'reserve') throw new LOGIN_SERVICE_UNAVAILABLE();
  if (stage === 'commit') throw new LOGIN_SERVICE_UNAVAILABLE();
  if (stage === 'save') throw new EMAIL_CODE_SAVE_FAILED();
  if (safeSmtpErrorCode(error) === 'ETIMEDOUT') throw new EMAIL_SERVER_TIMEOUT();
  throw new EMAIL_SEND_FAILED();
}
