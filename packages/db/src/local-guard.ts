const LOCAL_EXACT_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  'postgres',
  'host.docker.internal',
  'host.orb.internal',
]);

const LOCAL_HOST_SUFFIXES = ['.local'] as const;
const POSTGRES_PROTOCOLS = new Set(['postgres:', 'postgresql:']);
const FORBIDDEN_HOST_OVERRIDE_PARAMS = new Set(['host', 'hostaddr']);

export const DEFAULT_LOCAL_DB_PORT = 55_432;

export const buildDefaultLocalDatabaseUrl = (port: number = DEFAULT_LOCAL_DB_PORT): string =>
  `postgresql://moelian:moelian@127.0.0.1:${port}/moelian?schema=public`;

const normalizeHostname = (rawHostname: string): string => {
  const lower = rawHostname.trim().toLowerCase();
  if (lower.startsWith('[') && lower.endsWith(']')) {
    return lower.slice(1, -1);
  }
  return lower;
};

export const isLocalDatabaseUrl = (databaseUrl: string): boolean => {
  const trimmed = databaseUrl.trim();
  if (trimmed.length === 0) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (!POSTGRES_PROTOCOLS.has(parsed.protocol)) {
    return false;
  }

  // libpq / pg-connection-string 会让查询参数 ?host= / ?hostaddr= 覆盖 URL 主机名，一律拦截以防绕过。
  for (const key of parsed.searchParams.keys()) {
    if (FORBIDDEN_HOST_OVERRIDE_PARAMS.has(key.trim().toLowerCase())) {
      return false;
    }
  }

  const host = normalizeHostname(parsed.hostname);
  if (host.length === 0 || host.startsWith('.') || host.endsWith('.') || host.includes('..')) {
    return false;
  }
  if (LOCAL_EXACT_HOSTS.has(host)) {
    return true;
  }
  return LOCAL_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
};

export const assertLocalDatabaseUrl = (
  databaseUrl: string | undefined,
  actionName: string,
): string => {
  const trimmed = databaseUrl?.trim() ?? '';
  if (trimmed.length === 0) {
    throw new Error(`Refusing ${actionName}: DATABASE_URL is not set`);
  }
  if (!isLocalDatabaseUrl(trimmed)) {
    throw new Error(
      `Refusing ${actionName} on non-local database (allowed: localhost, 127.0.0.1, ::1, postgres, host.docker.internal, host.orb.internal, *.local; ?host= and ?hostaddr= forbidden)`,
    );
  }
  return trimmed;
};
