import template from '../templates/email-code.html';
import type { EmailCodePurpose } from '~/server/repository/email-verification';

export function buildEmailCodeMessage(from: string, email: string, purpose: EmailCodePurpose, code: string, ttlSeconds: number) {
  const action = { register: '注册', login: '登录', reset: '重置密码' }[purpose];
  const validity = ttlSeconds % 60 === 0 ? `${ttlSeconds / 60} 分钟` : `${ttlSeconds} 秒`;
  const values = { action, code, validity };
  return {
    from: { name: 'moelian', address: from },
    to: email,
    subject: `moelian ${action}验证码`,
    text: `您的${action}验证码是 ${code}，${validity}内有效。请勿将验证码提供给他人。若非本人操作，请忽略此邮件。`,
    html: template.replace(/{{(action|code|validity)}}/g, (_, key: keyof typeof values) => values[key]),
  };
}
