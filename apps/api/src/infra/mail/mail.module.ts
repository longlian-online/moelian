import { Global, Module } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppLoggerService } from '#infra/observability/logger.service.ts';

import { DisabledMailService } from './disabled-mail.service.ts';
import { LocalFileMailService } from './local-file-mail.service.ts';
import { MailService } from './mail.service.ts';
import { SmtpMailService } from './smtp-mail.service.ts';

@Global()
@Module({
  providers: [
    {
      provide: MailService,
      inject: [AppConfigService, { token: AppLoggerService, optional: true }],
      useFactory: (config: AppConfigService, logger?: AppLoggerService): MailService => {
        if (config.mail.driver === 'file') {
          return new LocalFileMailService(config, logger);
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
