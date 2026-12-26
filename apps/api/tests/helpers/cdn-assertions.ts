import { expect } from 'vitest';

export const MD5_HEX_PATTERN = /^[a-f0-9]{32}$/;
const DIGIT_PATTERN = /^\d+$/;

export const expectSignedCdnUrl = (
  url: string | null | undefined,
  expectedPath: string,
  expectedOrigin = 'https://storage.moelian.longlian.online',
): void => {
  expect(url).toBeTypeOf('string');
  const parsed = new URL(url ?? '');
  expect(parsed.origin).toBe(expectedOrigin);
  expect(parsed.pathname).toBe(expectedPath);
  expect(parsed.searchParams.get('token')).toMatch(MD5_HEX_PATTERN);
  expect(parsed.searchParams.get('t')).toMatch(DIGIT_PATTERN);
};
