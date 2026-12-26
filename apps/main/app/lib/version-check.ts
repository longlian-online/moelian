export const VERSION_ENDPOINT = '/version.json';
export const VISIBILITY_CHECK_COOLDOWN_MS = 60_000;
export const NAVIGATION_CHECK_COOLDOWN_MS = 300_000;
export const VERSION_RELOAD_TTL_MS = 180_000;

const VERSION_CHECK_TIMEOUT_MS = 5_000;

export interface VersionCheckerOptions {
  currentBuildId: string;
  endpoint?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  isOnline?: () => boolean;
  onUpdateDetected?: (remoteBuildId: string) => void;
}

export interface VersionChecker {
  hasUpdate: () => boolean;
  check: (cooldownMs: number) => Promise<boolean>;
}

export const parseVersionBuildId = (payload: unknown): string | null => {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return null;
  }
  const buildId: unknown = Reflect.get(payload, 'buildId');
  if (typeof buildId !== 'string') {
    return null;
  }
  const normalized = buildId.trim();
  return normalized.length > 0 ? normalized : null;
};

export const shouldReloadForNavigation = (toPath: string, fromPath: string): boolean =>
  toPath !== fromPath;

const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);

export const createVersionChecker = (options: VersionCheckerOptions): VersionChecker => {
  const currentBuildId = options.currentBuildId.trim();
  const endpoint = options.endpoint ?? VERSION_ENDPOINT;
  const timeoutMs = options.timeoutMs ?? VERSION_CHECK_TIMEOUT_MS;
  const executeFetch = options.fetchImpl ?? defaultFetch;
  const now = options.now ?? Date.now;
  const isOnline = options.isOnline;

  let updateAvailable = false;
  let lastCheckedAt = now();
  let inFlight: Promise<boolean> | null = null;

  const runCheck = async (): Promise<boolean> => {
    const controller = new AbortController();
    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            controller.abort();
          }, timeoutMs)
        : undefined;

    try {
      const response = await executeFetch(endpoint, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'omit',
        headers: { accept: 'application/json' },
        signal: controller.signal,
      });
      if (!response.ok) {
        return false;
      }

      const payload: unknown = await response.json();
      const remoteBuildId = parseVersionBuildId(payload);
      if (remoteBuildId === null || remoteBuildId === currentBuildId) {
        return false;
      }

      updateAvailable = true;
      options.onUpdateDetected?.(remoteBuildId);
      return true;
    } catch {
      // pass
      return false;
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      inFlight = null;
    }
  };

  const check = (cooldownMs: number): Promise<boolean> => {
    if (currentBuildId.length === 0) {
      return Promise.resolve(false);
    }
    if (updateAvailable) {
      return Promise.resolve(true);
    }
    if (inFlight !== null) {
      return inFlight;
    }
    if (isOnline !== undefined && !isOnline()) {
      return Promise.resolve(false);
    }

    const currentTime = now();
    if (currentTime - lastCheckedAt < cooldownMs) {
      return Promise.resolve(false);
    }

    lastCheckedAt = currentTime;
    inFlight = runCheck();
    return inFlight;
  };

  return {
    hasUpdate: () => updateAvailable,
    check,
  };
};
