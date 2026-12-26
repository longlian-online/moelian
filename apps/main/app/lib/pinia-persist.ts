import type { PiniaPlugin, StateTree } from 'pinia';
import type { UnwrapRef } from 'vue';

type UnwrappedState<S extends StateTree> = {
  [K in keyof S]: UnwrapRef<S[K]>;
};

interface PiniaPersistOptions<S extends StateTree = StateTree> {
  readonly key: string;
  readonly sanitize: (raw: unknown) => Partial<UnwrappedState<S>>;
  readonly migrateLegacy?: () => Partial<UnwrappedState<S>> | null;
  readonly pick?: ReadonlyArray<keyof S & string>;
  readonly onSync?: (state: UnwrappedState<S>) => void;
}

declare module 'pinia' {
  export interface DefineStoreOptionsBase<S extends StateTree, Store> {
    persist?: PiniaPersistOptions<S>;
  }
}

export type PersistStorage = Pick<Storage, 'getItem' | 'setItem'>;

export interface PiniaPersistPluginConfig {
  readonly scheduleHydrate?: (callback: () => void) => (() => void) | void;
  readonly storage?: PersistStorage | null;
}

const getDefaultStorage = (): PersistStorage | null => {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

const readStoredRaw = (storage: PersistStorage, key: string): unknown => {
  try {
    const raw = storage.getItem(key);
    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
};

const extractSnapshot = (
  state: StateTree,
  pick?: ReadonlyArray<string>,
): Record<string, unknown> => {
  // 必须通过 Pinia reactive 代理读取属性，确保 Setup Store 中的 Ref 自动解包而非序列化原始 RefImpl。
  const keys = pick ?? Object.keys(state);
  const snapshot: Record<string, unknown> = {};
  for (const field of keys) {
    if (Object.hasOwn(state, field)) {
      snapshot[field] = state[field];
    }
  }
  return snapshot;
};

export const createPiniaPersistPlugin = (config: PiniaPersistPluginConfig = {}): PiniaPlugin => {
  const scheduleHydrate =
    config.scheduleHydrate ??
    ((callback) => {
      callback();
    });

  return ({ store, options }) => {
    const persist = options.persist;
    if (!persist) return;

    const storage = config.storage === undefined ? getDefaultStorage() : config.storage;
    if (!storage) return;

    let hydrating = false;
    let hydrated = false;

    const writeSnapshot = (state: StateTree) => {
      try {
        storage.setItem(persist.key, JSON.stringify(extractSnapshot(state, persist.pick)));
      } catch {
        // 无痕模式或存储配额已满时跳过本地写入，不影响当前页交互。
      }
    };

    const hydrate = () => {
      const storedPatch = persist.sanitize(readStoredRaw(storage, persist.key));
      const legacyPatch = persist.migrateLegacy?.() ?? null;
      const merged = {
        ...legacyPatch,
        ...storedPatch,
      };

      hydrating = true;
      try {
        if (Object.keys(merged).length > 0) {
          store.$patch(merged);
        }
      } finally {
        hydrating = false;
        hydrated = true;
      }

      if (legacyPatch !== null && Object.keys(legacyPatch).length > 0) {
        writeSnapshot(store.$state);
      }
      persist.onSync?.(store.$state);
    };

    store.$subscribe(
      (_mutation, state) => {
        if (hydrating || !hydrated) return;
        writeSnapshot(state);
        persist.onSync?.(state);
      },
      { flush: 'sync', detached: true },
    );

    scheduleHydrate(hydrate);
  };
};
