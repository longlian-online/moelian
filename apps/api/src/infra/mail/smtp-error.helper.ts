const SMTP_FAILURE = 'SMTP 邮件发送失败';
const SMTP_FAILURE_CODES = new Set([
  'EAUTH',
  'EENVELOPE',
  'EMESSAGE',
  'EDNS',
  'ECONNECTION',
  'ETIMEDOUT',
  'ESOCKET',
  'ETLS',
  'EREQUIRETLS',
  'ECONFIG',
]);

export const smtpSendError = (error: unknown): Error => {
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  return new Error(
    typeof code === 'string' && SMTP_FAILURE_CODES.has(code)
      ? `${SMTP_FAILURE}（${code}）`
      : SMTP_FAILURE,
  );
};
