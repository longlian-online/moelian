import type { ModuleRuntimeHooks } from 'vuetify-nuxt-module';

declare module '#app' {
  interface RuntimeNuxtHooks extends ModuleRuntimeHooks {}
}
