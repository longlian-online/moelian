import { Controller, Get } from '@nestjs/common';

import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DOCS_ROUTE, OPENAPI_ROUTE } from '#infra/docs/docs.controller.ts';
import { Public } from '#infra/security/auth.decorators.ts';

interface WelcomePayload {
  readonly service: 'moelian-api';
  readonly message: string;
  readonly docs?: string;
  readonly openapi?: string;
}

@Controller()
@Public()
export class SystemController {
  constructor(private readonly config: AppConfigService) {}

  @Get()
  welcome(): WelcomePayload {
    return {
      service: 'moelian-api',
      message: '欢迎来到 moelian API 🌸',
      ...(this.config.docs.enabled
        ? {
            docs: `/${DOCS_ROUTE}`,
            openapi: `/${OPENAPI_ROUTE}`,
          }
        : {}),
    };
  }
}
