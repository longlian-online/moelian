import { Injectable } from '@nestjs/common';

import type { MailMessage } from '#infra/mail/mail.service.ts';
import type { UserCodeBody } from '@moelian/contracts/user';

import { renderUserCodeMailHtml } from './verification-mail-template.helper.ts';
import { USER_CODE_TTL_MS } from './verification.constants.ts';

@Injectable()
export class VerificationMapper {
  toVerificationMail(email: string, code: string, purpose: UserCodeBody['purpose']): MailMessage {
    const title = purpose === 'REGISTER' ? '注册验证码' : '重置密码验证码';
    const validity = `${USER_CODE_TTL_MS / 60_000} 分钟`;
    return {
      to: email,
      subject: `moelian ${title}`,
      text: `您的${title}是 ${code}，${validity}内有效。请勿将验证码提供给他人。若非本人操作，请忽略此邮件。`,
      html: renderUserCodeMailHtml(code, validity, title),
    };
  }
}
