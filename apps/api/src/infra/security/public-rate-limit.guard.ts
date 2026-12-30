import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';

import { AppError } from '#infra/errors/app-error.ts';
import type { PublicRateLimitScope } from '@moelian/contracts/common';

import { PublicRateLimitEvaluatorRegistry } from './public-rate-limit-evaluator.ts';
import { PUBLIC_RATE_LIMIT_SCOPE_KEY } from './public-rate-limit.decorator.ts';

const extractClientIp = (req: NodeRequest): string => {
  if (typeof req.ip === 'string' && req.ip.length > 0) {
    return req.ip;
  }
  const remote = req.socket.remoteAddress;
  return typeof remote === 'string' && remote.length > 0 ? remote : 'unknown';
};

@Injectable()
export class PublicRateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly evaluator: PublicRateLimitEvaluatorRegistry,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const scope = this.reflector.getAllAndOverride<PublicRateLimitScope | undefined>(
      PUBLIC_RATE_LIMIT_SCOPE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!scope) {
      return true;
    }

    const http = context.switchToHttp();
    const req = http.getRequest<NodeRequest>();
    const res = http.getResponse<NodeResponse>();

    const decision = await this.evaluator.evaluate(scope, extractClientIp(req));
    if (!decision.allowed) {
      res.setHeader('Retry-After', String(decision.retryAfterSeconds));
      throw new AppError('TOO_MANY_REQUESTS', decision.message, {
        data: {
          retryAfterSeconds: decision.retryAfterSeconds,
          scope: decision.scope,
        },
      });
    }

    return true;
  }
}
