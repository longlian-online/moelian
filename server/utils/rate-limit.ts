import { isIP, SocketAddress } from 'node:net';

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
