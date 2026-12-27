import { isSafeOgRequestPath } from '#shared/seo/og-card';

export const assertSafeOgRequest = (rawPath: string): void => {
  if (!isSafeOgRequestPath(rawPath)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid OG image parameters',
    });
  }
};

export default defineEventHandler((event) => {
  assertSafeOgRequest(event.path || (event.node.req.url ?? ''));
});
