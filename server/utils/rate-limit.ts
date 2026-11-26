import { isIP, SocketAddress } from 'node:net';

import type { H3Event } from 'h3';
import { setResponseStatus } from 'h3';

import { reserveRateLimit } from '#server/repository/rate-limit';
import { TOO_MANY_REQUESTS } from '#server/types/business_exception';
import type { Prisma } from '~~/generated/prisma/client';

const INTEGER_PATTERN = /^\d+$/;

const normalizeIp = (value: string | undefined) => {
  const address = value?.trim();
  if (!address || address.includes('%')) return undefined;
  const version = isIP(address);
  if (version === 4) return address;
  if (version !== 6) return undefined;
  const canonical = new SocketAddress({ address, family: 'ipv6' }).address;
  return canonical.startsWith('::ffff:') ? canonical.slice(7) : canonical;
};

export const rateLimitSource = (
  remoteAddress: string | undefined,
  forwardedFor: string | undefined,
  trustedProxies: unknown,
) => {
  const peer = normalizeIp(remoteAddress);
  if (!peer) return 'unknown';
  const trusted = new Set(
    typeof trustedProxies === 'string' ? trustedProxies.split(',').map(normalizeIp) : [],
  );
  if (!trusted.has(peer)) return peer;

  const hops = forwardedFor?.split(',').toReversed() ?? [];
  for (const hop of hops) {
    const address = normalizeIp(hop);
    if (!address) return 'unknown';
    if (!trusted.has(address)) return address;
  }
  return 'unknown';
};

export const positiveRateLimitValue = (value: unknown, fallback: number) => {
  const number =
    typeof value === 'number' || (typeof value === 'string' && INTEGER_PATTERN.test(value.trim()))
      ? Number(value)
      : NaN;
  return Number.isInteger(number) && number > 0 && number <= 2_147_483_647 ? number : fallback;
};

interface RateLimitRule {
  scope: string;
  windowSeconds: number;
  maxRequests: number;
  getOverrides?: (config: ReturnType<typeof useRuntimeConfig>) => {
    windowSeconds?: unknown;
    maxRequests?: unknown;
  };
}

export const defineRateLimitedHandler = <Input, Output>({
  validate,
  rateLimit,
  handle,
  around,
}: {
  validate: (event: H3Event) => Input | Promise<Input>;
  rateLimit: RateLimitRule;
  handle: (input: Input, event: H3Event, tx?: Prisma.TransactionClient) => Output | Promise<Output>;
  around?: (
    input: Input,
    event: H3Event,
    run: (tx?: Prisma.TransactionClient) => Promise<Output>,
  ) => Output | Promise<Output>;
}) =>
  defineWrappedResponseHandler(async (event) => {
    const input = await validate(event);
    const run = async (tx?: Prisma.TransactionClient) => {
      const config = useRuntimeConfig(event);
      const overrides = rateLimit.getOverrides?.(config);
      const request = {
        scope: rateLimit.scope,
        sourceKey: rateLimitSource(
          event.node.req.socket.remoteAddress,
          getHeader(event, 'x-forwarded-for'),
          config.rateLimit.trustedProxies,
        ),
        windowSeconds: positiveRateLimitValue(overrides?.windowSeconds, rateLimit.windowSeconds),
        maxRequests: positiveRateLimitValue(overrides?.maxRequests, rateLimit.maxRequests),
      };
      const retryAfter = await (tx ? reserveRateLimit(request, tx) : reserveRateLimit(request));
      if (retryAfter !== null) {
        setResponseStatus(event, 429);
        setHeader(event, 'Retry-After', retryAfter);
        throw new TOO_MANY_REQUESTS();
      }
      return handle(input, event, tx);
    };
    return around ? around(input, event, run) : run();
  });
