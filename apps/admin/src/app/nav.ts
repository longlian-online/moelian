export const APP_NAV_PATHS = ['/', '/staging', '/works', '/tags', '/feedback', '/admins'] as const;

export type AppNavPath = (typeof APP_NAV_PATHS)[number];
