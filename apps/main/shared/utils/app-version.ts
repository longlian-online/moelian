export const APP_VERSION_ENDPOINT = '/version.json';

export interface AppVersionPayload {
  buildId: string;
  version: string;
}

export const parseVersionBuildId = (payload: unknown): string | null => {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return null;
  }
  if (!('buildId' in payload) || typeof payload.buildId !== 'string') {
    return null;
  }
  const normalized = payload.buildId.trim();
  return normalized.length > 0 ? normalized : null;
};
