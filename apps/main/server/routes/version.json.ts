import type { AppVersionPayload } from '#shared/utils/app-version';

export default defineEventHandler((event) => {
  const config = useRuntimeConfig(event);
  return {
    buildId: config.app.buildId,
    version: config.public.appVersion,
  } satisfies AppVersionPayload;
});
