export const MAIL_MAX_IN_FLIGHT = 3;

export interface MailAttachment {
  readonly filename: string;
  readonly content: Buffer;
  readonly cid: string;
  readonly contentType: string;
  readonly contentDisposition?: 'inline' | 'attachment';
}

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: ReadonlyArray<MailAttachment>;
}

export abstract class MailService {
  abstract assertAvailable(): void;
  abstract send(message: MailMessage): Promise<void>;
}
