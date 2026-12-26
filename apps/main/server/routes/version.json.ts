export interface AppVersionPayload {
  buildId: string;
  version: string;
}

export const buildAppVersionPayload = (buildId: string, version: string): AppVersionPayload => ({
  buildId,
  version,
});

export default defineEventHandler((event) => {
  const config = useRuntimeConfig(event);
  return buildAppVersionPayload(config.app.buildId, config.public.appVersion);
});
