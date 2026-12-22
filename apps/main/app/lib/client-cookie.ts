import type { CookieOptions } from '#app';

const PREFERENCE_COOKIE_OPTIONS = {
  maxAge: 60 * 60 * 24 * 365,
  sameSite: 'lax' as const,
};

type ClientCookieReadOptions<T> = Pick<CookieOptions<T | undefined>, 'decode'>;
type ClientCookieWriteOptions<T> = Pick<CookieOptions<T>, 'decode' | 'encode'>;

const runInOptionalNuxtContext = (
  nuxtApp: ReturnType<typeof tryUseNuxtApp>,
  fn: () => void,
): void => {
  if (nuxtApp) {
    void nuxtApp.runWithContext(fn);
  } else {
    fn();
  }
};

export const readClientCookie = <T>(
  name: string,
  options?: ClientCookieReadOptions<T>,
  nuxtApp = tryUseNuxtApp(),
): T | undefined => {
  if (!import.meta.client) return undefined;
  let value: T | undefined;
  runInOptionalNuxtContext(nuxtApp, () => {
    value = useCookie<T | undefined>(name, {
      ...PREFERENCE_COOKIE_OPTIONS,
      ...(options?.decode ? { decode: options.decode } : {}),
      readonly: true,
    }).value;
  });
  return value;
};

export const writeClientCookie = <T>(
  name: string,
  value: T,
  options?: ClientCookieWriteOptions<T>,
  nuxtApp = tryUseNuxtApp(),
): void => {
  if (!import.meta.client) return;
  runInOptionalNuxtContext(nuxtApp, () => {
    const cookie = useCookie<T>(name, {
      ...PREFERENCE_COOKIE_OPTIONS,
      ...(options?.decode ? { decode: options.decode } : {}),
      ...(options?.encode ? { encode: options.encode } : {}),
    });
    cookie.value = value;
  });
};
