/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_MAIN_SITE_URL?: string;
  readonly VITE_DEV_ENV_BADGE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
