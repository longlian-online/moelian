import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';

import type { DbClient } from '@moelian/db';

import { DB_CLIENT } from '../db/db.tokens.ts';
import { Public } from '../security/auth.decorators.ts';

@Controller()
@Public()
@SkipThrottle()
export class HealthController {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  @Get('healthz')
  healthz(): { readonly status: 'ok'; readonly uptime: number } {
    return {
      status: 'ok',
      uptime: Math.floor(process.uptime()),
    };
  }

  @Get('readyz')
  async readyz(): Promise<{ readonly status: 'ok'; readonly database: 'up' }> {
    try {
      await this.db.$queryRaw`SELECT 1`;
      return { status: 'ok', database: 'up' };
    } catch {
      throw new ServiceUnavailableException({
        status: 'error',
        database: 'down',
      });
    }
  }
}
