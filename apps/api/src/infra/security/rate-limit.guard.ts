import { CanActivate, ExecutionContext, Injectable, RequestMethod } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';

import { AppError } from '#infra/errors/app-error.ts';
import { collectRateLimitCatalog, contract } from '@moelian/contracts';
import { GLOBAL_DEFAULT_RULE_KEY } from '@moelian/contracts/common';
import type { RateLimitRule } from '@moelian/contracts/common';

import { RateLimitEvaluatorRegistry } from './rate-limit-evaluator.ts';
import { RATE_LIMIT_INLINE_KEY, SKIP_RATE_LIMIT_KEY } from './rate-limit.decorator.ts';
import type { InlineRateLimitSpec } from './rate-limit.decorator.ts';

const NEST_PATH_METADATA = 'path';
const NEST_METHOD_METADATA = 'method';
const LEADING_SLASHES_RE = /^\/+/;

const REQUEST_METHOD_NAMES: Readonly<Record<number, string>> = {
  [RequestMethod.GET]: 'GET',
  [RequestMethod.POST]: 'POST',
  [RequestMethod.PUT]: 'PUT',
  [RequestMethod.DELETE]: 'DELETE',
  [RequestMethod.PATCH]: 'PATCH',
  [RequestMethod.OPTIONS]: 'OPTIONS',
  [RequestMethod.HEAD]: 'HEAD',
};

const normalizeNestPath = (...segments: Array<string | undefined>): string => {
  const cleaned = segments
    .filter((segment): segment is string => typeof segment === 'string' && segment.length > 0)
    .map((segment) => segment.replace(/^\/+|\/+$/g, ''))
    .filter((segment) => segment.length > 0)
    .join('/');
  return cleaned.length > 0 ? `/${cleaned}` : '/';
};

const toNestPattern = (openApiPath: string): string =>
  normalizeNestPath(openApiPath.replaceAll(/\{([^}]+)\}/g, ':$1'));

const buildRouteRuleKeyIndex = (): ReadonlyMap<string, string> => {
  const index = new Map<string, string>();
  for (const entry of collectRateLimitCatalog(contract)) {
    for (const route of entry.routes) {
      index.set(`${route.method.toUpperCase()} ${toNestPattern(route.path)}`, entry.ruleKey);
    }
  }
  return index;
};

const ROUTE_TO_RULE_KEY = buildRouteRuleKeyIndex();

const extractClientIp = (req: NodeRequest): string => {
  if (typeof req.ip === 'string' && req.ip.length > 0) {
    return req.ip;
  }
  const remote = req.socket.remoteAddress;
  return typeof remote === 'string' && remote.length > 0 ? remote : 'unknown';
};

const firstMetadataPath = (raw: string | Array<string> | undefined): string => {
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0];
  return '';
};

type ResolvedHandlerTarget =
  | { kind: 'skip' }
  | { kind: 'rule'; ruleKey: string; inlineRule?: RateLimitRule };

@Injectable()
export class AppRateLimitGuard implements CanActivate {
  private readonly handlerTargetCache = new WeakMap<object, ResolvedHandlerTarget>();

  constructor(
    private readonly reflector: Reflector,
    private readonly evaluator: RateLimitEvaluatorRegistry,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') {
      return true;
    }

    const target = this.resolveTarget(context);
    if (target.kind === 'skip') {
      return true;
    }

    const http = context.switchToHttp();
    const req = http.getRequest<NodeRequest>();
    const res = http.getResponse<NodeResponse>();

    const decision = await this.evaluator.evaluate(
      target.ruleKey,
      extractClientIp(req),
      target.inlineRule,
    );
    if (!decision.allowed) {
      res.setHeader('Retry-After', String(decision.retryAfterSeconds));
      throw new AppError('TOO_MANY_REQUESTS', decision.message, {
        data: {
          retryAfterSeconds: decision.retryAfterSeconds,
          scope: decision.scope,
          ruleKey: decision.ruleKey,
        },
      });
    }

    return true;
  }

  private resolveTarget(context: ExecutionContext): ResolvedHandlerTarget {
    const handler = context.getHandler();
    const cached = this.handlerTargetCache.get(handler);
    if (cached) {
      return cached;
    }

    const resolved = this.computeHandlerTarget(context);
    this.handlerTargetCache.set(handler, resolved);
    return resolved;
  }

  private computeHandlerTarget(context: ExecutionContext): ResolvedHandlerTarget {
    const handler = context.getHandler();
    const controller = context.getClass();

    const skipped = this.reflector.getAllAndOverride<boolean | undefined>(SKIP_RATE_LIMIT_KEY, [
      handler,
      controller,
    ]);
    if (skipped) {
      return { kind: 'skip' };
    }

    const controllerPath = firstMetadataPath(
      this.reflector.get<string | Array<string> | undefined>(NEST_PATH_METADATA, controller),
    );
    const handlerPath = firstMetadataPath(
      this.reflector.get<string | Array<string> | undefined>(NEST_PATH_METADATA, handler),
    );
    const fullPath = normalizeNestPath(controllerPath, handlerPath);

    const inlineSpec = this.reflector.getAllAndOverride<InlineRateLimitSpec | undefined>(
      RATE_LIMIT_INLINE_KEY,
      [handler, controller],
    );
    if (inlineSpec) {
      const ruleKey =
        inlineSpec.key ?? `inline.${fullPath.replace(LEADING_SLASHES_RE, '').replaceAll('/', '.')}`;
      return {
        kind: 'rule',
        ruleKey,
        inlineRule: {
          enabled: true,
          perIp: {
            windowSeconds: inlineSpec.windowSeconds,
            maxRequests: inlineSpec.maxRequests,
            blockSeconds: inlineSpec.blockSeconds ?? 0,
          },
          globalHourlyBudget: null,
          ...(inlineSpec.message ? { message: inlineSpec.message } : {}),
        },
      };
    }

    if (fullPath === '/admin' || fullPath.startsWith('/admin/')) {
      return { kind: 'skip' };
    }

    const methodEnum = this.reflector.get<number | undefined>(NEST_METHOD_METADATA, handler);
    const methodName = methodEnum !== undefined ? REQUEST_METHOD_NAMES[methodEnum] : undefined;
    if (methodName) {
      const matchedKey = ROUTE_TO_RULE_KEY.get(`${methodName} ${fullPath}`);
      if (matchedKey) {
        return { kind: 'rule', ruleKey: matchedKey };
      }
    }

    return { kind: 'rule', ruleKey: GLOBAL_DEFAULT_RULE_KEY };
  }
}
