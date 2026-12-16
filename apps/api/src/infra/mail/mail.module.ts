import { Global, Module } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';

import { DisabledMailService } from './disabled-mail.service.ts';
import { LocalFileMailService } from './local-file-mail.service.ts';
import { MailService } from './mail.service.ts';
import { SmtpMailService } from './smtp-mail.service.ts';

@Global()
@Module({
  providers: [
    {
      provide: MailService,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): MailService => {
        if (config.mail.driver === 'file') {
          return new LocalFileMailService(config);
        }
        if (config.mail.driver === 'smtp') {
          return new SmtpMailService(config);
        }
        return new DisabledMailService();
      },
    },
  ],
  exports: [MailService],
})
export class MailModule {}
