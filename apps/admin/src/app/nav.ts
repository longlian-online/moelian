export const APP_NAV_PATHS = ['/', '/works', '/tags', '/feedback', '/admins'] as const;

export type AppNavPath = (typeof APP_NAV_PATHS)[number];
