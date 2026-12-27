import { APP_VERSION_ENDPOINT, parseVersionBuildId } from '#shared/utils/app-version';

export const VISIBILITY_CHECK_COOLDOWN_MS = 60_000;
export const NAVIGATION_CHECK_COOLDOWN_MS = 300_000;
export const VERSION_RELOAD_TTL_MS = 180_000;
export const VERSION_RELOAD_STORAGE_KEY = 'moelian:version-reload';

const VERSION_CHECK_TIMEOUT_MS = 5_000;

export interface VersionCheckerOptions {
  currentBuildId: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  isOnline?: () => boolean;
  onUpdateDetected?: (remoteBuildId: string) => void;
}

export interface VersionChecker {
  getPendingBuildId: () => string | null;
  check: (cooldownMs: number) => Promise<boolean>;
}

export type VersionReloadLocationLike = Pick<
  Location,
  'origin' | 'protocol' | 'pathname' | 'search' | 'assign' | 'reload'
>;

export interface TriggerVersionReloadOptions {
  remoteBuildId: string;
  baseUrl: string;
  fullPath: string;
  ttlMs?: number;
  now?: () => number;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  location: VersionReloadLocationLike;
}

interface RouteLocationLike {
  path: string;
  fullPath: string;
}

export interface VersionCheckRouterLike {
  beforeEach: (
    guard: (
      to: RouteLocationLike,
      from: RouteLocationLike,
    ) => boolean | Promise<never> | undefined | void,
  ) => () => void;
  afterEach: (hook: (to: RouteLocationLike, from: RouteLocationLike) => void) => () => void;
}

export interface VersionCheckDocumentLike extends Pick<Document, 'visibilityState'> {
  addEventListener: (type: 'visibilitychange', listener: () => void) => void;
  removeEventListener: (type: 'visibilitychange', listener: () => void) => void;
}

export interface VersionCheckRuntimeDeps {
  currentBuildId: string;
  baseUrl: string;
  router: VersionCheckRouterLike;
  document: VersionCheckDocumentLike;
  location: VersionReloadLocationLike;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  afterHydration: (callback: () => (() => void) | void) => () => void;
  isOnline?: () => boolean;
  fetchImpl?: typeof fetch;
  now?: () => number;
  reloadTtlMs?: number;
}

interface ReloadCooldownRecord {
  buildId: string;
  expiresAt: number;
}

export const isCrossPathNavigation = (toPath: string, fromPath: string): boolean =>
  toPath !== fromPath;

export const joinBasePath = (baseUrl: string, fullPath: string): string => {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const normalizedPath = fullPath.startsWith('/') ? fullPath : `/${fullPath}`;
  return normalizedBase.length > 0 ? `${normalizedBase}${normalizedPath}` : normalizedPath;
};

const defaultFetch: typeof fetch = (input, init) => globalThis.fetch(input, init);

const createTimeoutSignal = (timeoutMs: number): AbortSignal | undefined => {
  if (
    timeoutMs <= 0 ||
    typeof AbortSignal === 'undefined' ||
    typeof AbortSignal.timeout !== 'function'
  ) {
    return undefined;
  }
  return AbortSignal.timeout(timeoutMs);
};

const readReloadCooldown = (
  storage: Pick<Storage, 'getItem'> | null | undefined,
): ReloadCooldownRecord | null => {
  if (!storage) return null;
  try {
    const raw = storage.getItem(VERSION_RELOAD_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    if (
      !('buildId' in parsed) ||
      typeof parsed.buildId !== 'string' ||
      !('expiresAt' in parsed) ||
      typeof parsed.expiresAt !== 'number'
    ) {
      return null;
    }
    return { buildId: parsed.buildId, expiresAt: parsed.expiresAt };
  } catch {
    // pass
    return null;
  }
};

export const tryTriggerVersionReload = (options: TriggerVersionReloadOptions): boolean => {
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? VERSION_RELOAD_TTL_MS;
  const currentTime = now();

  const recentReload = readReloadCooldown(options.storage);
  if (
    recentReload !== null &&
    recentReload.buildId === options.remoteBuildId &&
    recentReload.expiresAt > currentTime
  ) {
    return false;
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL(joinBasePath(options.baseUrl, options.fullPath), options.location.origin);
  } catch {
    // pass
    return false;
  }

  if (
    targetUrl.origin !== options.location.origin ||
    targetUrl.protocol !== options.location.protocol
  ) {
    return false;
  }

  try {
    const record: ReloadCooldownRecord = {
      buildId: options.remoteBuildId,
      expiresAt: currentTime + ttlMs,
    };
    options.storage?.setItem(VERSION_RELOAD_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // pass
  }

  const isSameDocument =
    targetUrl.pathname === options.location.pathname &&
    targetUrl.search === options.location.search;
  if (isSameDocument) {
    // popstate 命中同文档带 #hash URL 时 location.assign 仅触发锚点滚动，须显式 reload。
    options.location.reload();
  } else {
    options.location.assign(targetUrl.href);
  }
  return true;
};

export const createVersionChecker = (options: VersionCheckerOptions): VersionChecker => {
  const currentBuildId = options.currentBuildId.trim();
  const endpoint = joinBasePath(options.baseUrl ?? '/', APP_VERSION_ENDPOINT);
  const timeoutMs = options.timeoutMs ?? VERSION_CHECK_TIMEOUT_MS;
  const executeFetch = options.fetchImpl ?? defaultFetch;
  const now = options.now ?? Date.now;
  const isOnline = options.isOnline;

  let pendingBuildId: string | null = null;
  let lastCheckedAt = now();
  let inFlight: Promise<boolean> | null = null;

  const runCheck = async (): Promise<boolean> => {
    try {
      const signal = createTimeoutSignal(timeoutMs);
      const response = await executeFetch(endpoint, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'omit',
        headers: { accept: 'application/json' },
        ...(signal !== undefined ? { signal } : {}),
      });
      if (!response.ok) {
        return false;
      }

      const payload: unknown = await response.json();
      const remoteBuildId = parseVersionBuildId(payload);
      if (remoteBuildId === null || remoteBuildId === currentBuildId) {
        return false;
      }

      pendingBuildId = remoteBuildId;
      options.onUpdateDetected?.(remoteBuildId);
      return true;
    } catch {
      // pass
      return false;
    } finally {
      inFlight = null;
    }
  };

  const check = (cooldownMs: number): Promise<boolean> => {
    if (currentBuildId.length === 0) {
      return Promise.resolve(false);
    }
    if (pendingBuildId !== null) {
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
    getPendingBuildId: () => pendingBuildId,
    check,
  };
};

const noop = (): void => {};

export const setupVersionCheck = (deps: VersionCheckRuntimeDeps): (() => void) => {
  let stopHydrationListeners: () => void = noop;

  const checker = createVersionChecker({
    currentBuildId: deps.currentBuildId,
    baseUrl: deps.baseUrl,
    fetchImpl: deps.fetchImpl,
    now: deps.now,
    isOnline: deps.isOnline,
    onUpdateDetected: () => {
      stopHydrationListeners();
    },
  });

  const removeBeforeEach = deps.router.beforeEach((to, from) => {
    if (!isCrossPathNavigation(to.path, from.path)) {
      return undefined;
    }
    const remoteBuildId = checker.getPendingBuildId();
    if (remoteBuildId === null) {
      return undefined;
    }
    const reloaded = tryTriggerVersionReload({
      remoteBuildId,
      baseUrl: deps.baseUrl,
      fullPath: to.fullPath,
      ttlMs: deps.reloadTtlMs ?? VERSION_RELOAD_TTL_MS,
      now: deps.now,
      storage: deps.storage,
      location: deps.location,
    });
    // 整页跳转已入队；挂起守卫阻止 chunk 加载、组件卸载与 popstate 下 Vue Router 回退历史栈。
    return reloaded ? new Promise<never>(() => {}) : undefined;
  });

  const onVisibilityChange = () => {
    if (deps.document.visibilityState !== 'visible') return;
    void checker.check(VISIBILITY_CHECK_COOLDOWN_MS);
  };

  stopHydrationListeners = deps.afterHydration(() => {
    deps.document.addEventListener('visibilitychange', onVisibilityChange);
    const removeAfterEach = deps.router.afterEach((to, from) => {
      if (!isCrossPathNavigation(to.path, from.path)) return;
      void checker.check(NAVIGATION_CHECK_COOLDOWN_MS);
    });

    return () => {
      deps.document.removeEventListener('visibilitychange', onVisibilityChange);
      removeAfterEach();
    };
  });

  return () => {
    removeBeforeEach();
    stopHydrationListeners();
  };
};
