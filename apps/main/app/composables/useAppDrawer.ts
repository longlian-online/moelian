import type { InjectionKey, Ref } from 'vue';

interface AppDrawerController {
  drawer: Ref<boolean>;
  toggleDrawer: () => void;
}

const APP_DRAWER_KEY: InjectionKey<AppDrawerController> = Symbol('app-drawer');

export const provideAppDrawer = (): AppDrawerController => {
  const drawer = ref(false);
  const toggleDrawer = () => {
    drawer.value = !drawer.value;
  };
  const controller: AppDrawerController = { drawer, toggleDrawer };
  provide(APP_DRAWER_KEY, controller);
  return controller;
};

export const useAppDrawer = (): AppDrawerController =>
  inject(APP_DRAWER_KEY) ?? {
    drawer: ref(false),
    toggleDrawer: () => {},
  };
