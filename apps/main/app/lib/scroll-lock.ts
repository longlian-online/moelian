import { onScopeDispose } from 'vue';
import type { ScrollStrategyFunction, VuetifyOptions } from 'vuetify';

type ScrollStrategyProps = Parameters<ScrollStrategyFunction>[1];

export const DOCUMENT_SCROLL_LOCKED_CLASS = 'moelian-scroll-locked';
export const DOCUMENT_SCROLL_LOCKED_SCRIM_CLASS = 'moelian-scroll-locked--scrim';

const VUETIFY_SCROLL_LOCK_COMPONENTS = ['VOverlay', 'VDialog', 'VBottomSheet'] as const;

export interface DocumentScrollLockController {
  acquire: (options?: { hasScrim?: boolean }) => () => void;
  getActiveCount: () => number;
}

const controllersByDocument = new WeakMap<Document, DocumentScrollLockController>();

const resolveHasScrim = (props: ScrollStrategyProps): boolean =>
  'scrim' in props ? Boolean(props.scrim) : true;

export const isDocumentScrollLocked = (doc?: Document): boolean => {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);
  return Boolean(targetDoc?.documentElement.classList.contains(DOCUMENT_SCROLL_LOCKED_CLASS));
};

export const createDocumentScrollLockController = (
  doc?: Document,
): DocumentScrollLockController => {
  const activeLocks = new Set<symbol>();
  const scrimLocks = new Set<symbol>();

  const resolveDoc = (): Document | null =>
    doc ?? (typeof document !== 'undefined' ? document : null);

  const syncRootClasses = (targetDoc: Document) => {
    const root = targetDoc.documentElement;
    root.classList.toggle(DOCUMENT_SCROLL_LOCKED_CLASS, activeLocks.size > 0);
    root.classList.toggle(DOCUMENT_SCROLL_LOCKED_SCRIM_CLASS, scrimLocks.size > 0);
  };

  const acquire = (options?: { hasScrim?: boolean }): (() => void) => {
    const targetDoc = resolveDoc();
    if (!targetDoc) return () => {};

    const token = Symbol('scroll-lock');
    activeLocks.add(token);
    if (options?.hasScrim !== false) {
      scrimLocks.add(token);
    }
    syncRootClasses(targetDoc);

    let released = false;
    return () => {
      if (released) return;
      released = true;
      activeLocks.delete(token);
      scrimLocks.delete(token);
      syncRootClasses(targetDoc);
    };
  };

  return {
    acquire,
    getActiveCount: () => activeLocks.size,
  };
};

export const getDocumentScrollLockController = (doc?: Document): DocumentScrollLockController => {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);
  if (!targetDoc) {
    return createDocumentScrollLockController();
  }
  const existing = controllersByDocument.get(targetDoc);
  if (existing) return existing;
  const controller = createDocumentScrollLockController(targetDoc);
  controllersByDocument.set(targetDoc, controller);
  return controller;
};

/** 替换 Vuetify 默认的 fixed/offset 阻塞策略，复用 html 永久稳槽实现零横移引用计数锁滚。 */
export const createMoelianScrollLockStrategy =
  (controller?: DocumentScrollLockController): ScrollStrategyFunction =>
  (_data, props) => {
    if (typeof document === 'undefined') return;
    const activeController = controller ?? getDocumentScrollLockController(document);
    const release = activeController.acquire({ hasScrim: resolveHasScrim(props) });
    onScopeDispose(release);
  };

export const applyMoelianScrollLockDefaults = (
  vuetifyOptions: Pick<VuetifyOptions, 'defaults'>,
  strategy: ScrollStrategyFunction = createMoelianScrollLockStrategy(),
) => {
  const currentDefaults = vuetifyOptions.defaults;
  vuetifyOptions.defaults = {
    ...currentDefaults,
    ...Object.fromEntries(
      VUETIFY_SCROLL_LOCK_COMPONENTS.map((name) => [
        name,
        {
          ...currentDefaults?.[name],
          scrollStrategy: strategy,
        },
      ]),
    ),
  };
};
