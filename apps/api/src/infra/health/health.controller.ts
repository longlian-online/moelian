import { Controller, Get, HttpStatus, Inject, Res } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NodeResponse } from '@nestjs/platform-node';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { Public } from '#infra/security/auth.decorators.ts';
import { SkipRateLimit } from '#infra/security/rate-limit.decorator.ts';
import type { DbClient } from '@moelian/db';

export const HEALTHZ_ROUTE = 'healthz';
const READYZ_ROUTE = 'readyz';

@Controller()
@Public()
@SkipRateLimit()
export class HealthController {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly httpAdapterHost: HttpAdapterHost,
  ) {}

  @Get(HEALTHZ_ROUTE)
  healthz(): { status: 'ok'; uptime: number } {
    return {
      status: 'ok',
      uptime: Math.floor(process.uptime()),
    };
  }

  @Get(READYZ_ROUTE)
  async readyz(@Res() res: NodeResponse): Promise<void> {
    const { httpAdapter } = this.httpAdapterHost;
    try {
      await this.db.$queryRaw`SELECT 1`;
      httpAdapter.reply(res, { status: 'ok', database: 'up' }, HttpStatus.OK);
    } catch {
      httpAdapter.reply(res, { status: 'error', database: 'down' }, HttpStatus.SERVICE_UNAVAILABLE);
    }
  }
}
