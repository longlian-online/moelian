import { onScopeDispose } from 'vue';
import type { ScrollStrategyFunction } from 'vuetify';

import { getLayoutViewportWidth } from '~/utils/viewport';

type ScrollStrategyProps = Parameters<ScrollStrategyFunction>[1];

export const DOCUMENT_SCROLL_LOCKED_CLASS = 'moelian-scroll-locked';
export const DOCUMENT_SCROLL_LOCKED_SCRIM_CLASS = 'moelian-scroll-locked--scrim';
export const DOCUMENT_SCROLL_LOCKED_FALLBACK_CLASS = 'moelian-scroll-locked--fallback';
const SCROLLBAR_GAP_VAR = '--moelian-scrollbar-gap';

const IOS_DEVICE_RE = /iPad|iPhone|iPod/;
const MACINTOSH_UA_RE = /Macintosh/;
const WEBKIT_UA_RE = /AppleWebKit/;
const INTERACTIVE_TOUCH_SELECTOR = '.vue-advanced-cropper, [data-scroll-lock-allow]';

export interface ScrollLockEnvironment {
  window: Window;
  document: Document;
  supportsScrollbarGutter?: () => boolean;
  isIosWebKit?: () => boolean;
}

export interface DocumentScrollLockController {
  acquire: (options?: { hasScrim?: boolean }) => () => void;
  getActiveCount: () => number;
}

const defaultSupportsScrollbarGutter = (doc: Document): boolean => {
  if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function') {
    return CSS.supports('scrollbar-gutter', 'stable');
  }
  return 'scrollbarGutter' in doc.documentElement.style;
};

const defaultIsIosWebKit = (win: Window): boolean => {
  const { userAgent, maxTouchPoints } = win.navigator;
  const isIosDevice =
    IOS_DEVICE_RE.test(userAgent) || (MACINTOSH_UA_RE.test(userAgent) && maxTouchPoints > 1);
  return isIosDevice && WEBKIT_UA_RE.test(userAgent);
};

const isScrollableElement = (el: HTMLElement, win: Window): boolean => {
  const style = win.getComputedStyle(el);
  return (
    style.overflowY === 'auto' ||
    style.overflowY === 'scroll' ||
    style.overflowX === 'auto' ||
    style.overflowX === 'scroll'
  );
};

const findScrollableAncestor = (
  target: Element | null,
  win: Window,
  doc: Document,
): HTMLElement | null => {
  let current = target;
  while (
    current instanceof HTMLElement &&
    current !== doc.documentElement &&
    current !== doc.body
  ) {
    if (isScrollableElement(current, win)) return current;
    current = current.parentElement;
  }
  return null;
};

const shouldAllowTouchMove = (event: TouchEvent, target: Element | null, win: Window): boolean => {
  if (!target) return false;
  if (target.closest(INTERACTIVE_TOUCH_SELECTOR)) return true;

  if (
    typeof event.composedPath === 'function' &&
    event.composedPath().some((node) => node instanceof HTMLInputElement && node.type === 'range')
  ) {
    return true;
  }

  const selection = win.getSelection();
  if (selection && !selection.isCollapsed && selection.containsNode(target, true)) {
    return true;
  }

  if (
    (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) &&
    target === target.ownerDocument.activeElement &&
    target.selectionStart !== null &&
    target.selectionEnd !== null &&
    target.selectionStart < target.selectionEnd
  ) {
    return true;
  }

  return false;
};

const attachIosTouchScrollGuard = (win: Window, doc: Document): (() => void) => {
  let scrollable: HTMLElement | null = null;
  let allowTouchMove = false;

  const onTouchStart = (event: TouchEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    allowTouchMove = shouldAllowTouchMove(event, target, win);
    scrollable = allowTouchMove ? null : findScrollableAncestor(target, win, doc);
  };

  const onTouchMove = (event: TouchEvent) => {
    if (event.touches.length > 1 || allowTouchMove) return;
    if (!scrollable || scrollable === doc.documentElement || scrollable === doc.body) {
      event.preventDefault();
      return;
    }
    // WebKit bug 243452：未实际溢出的 overflow: auto 容器在 iOS 上不会拦截滚动穿透。
    if (
      scrollable.scrollHeight <= scrollable.clientHeight &&
      scrollable.scrollWidth <= scrollable.clientWidth
    ) {
      event.preventDefault();
    }
  };

  doc.addEventListener('touchstart', onTouchStart, { passive: false, capture: true });
  doc.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });

  return () => {
    doc.removeEventListener('touchstart', onTouchStart, { capture: true });
    doc.removeEventListener('touchmove', onTouchMove, { capture: true });
  };
};

const resolveHasScrim = (props: ScrollStrategyProps): boolean => {
  if ('scrim' in props) {
    return Boolean(props.scrim);
  }
  return true;
};

export const isDocumentScrollLocked = (doc?: Document): boolean => {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);
  return Boolean(targetDoc?.documentElement.classList.contains(DOCUMENT_SCROLL_LOCKED_CLASS));
};

export const createDocumentScrollLockController = (
  env?: ScrollLockEnvironment,
): DocumentScrollLockController => {
  const activeLocks = new Set<symbol>();
  const scrimLocks = new Set<symbol>();
  let detachIosGuard: (() => void) | null = null;

  const resolveEnv = (): {
    win: Window;
    doc: Document;
    supportsGutter: boolean;
    iosWebKit: boolean;
  } | null => {
    const win = env?.window ?? (typeof window !== 'undefined' ? window : undefined);
    const doc = env?.document ?? (typeof document !== 'undefined' ? document : undefined);
    if (!win || !doc) return null;
    return {
      win,
      doc,
      supportsGutter: env?.supportsScrollbarGutter
        ? env.supportsScrollbarGutter()
        : defaultSupportsScrollbarGutter(doc),
      iosWebKit: env?.isIosWebKit ? env.isIosWebKit() : defaultIsIosWebKit(win),
    };
  };

  const syncScrimClass = (doc: Document) => {
    doc.documentElement.classList.toggle(DOCUMENT_SCROLL_LOCKED_SCRIM_CLASS, scrimLocks.size > 0);
  };

  const acquire = (options?: { hasScrim?: boolean }): (() => void) => {
    const resolved = resolveEnv();
    if (!resolved) return () => {};

    const { win, doc, supportsGutter, iosWebKit } = resolved;
    const token = Symbol('scroll-lock');
    const wasUnlocked = activeLocks.size === 0;
    activeLocks.add(token);
    if (options?.hasScrim !== false) {
      scrimLocks.add(token);
    }

    if (wasUnlocked) {
      const root = doc.documentElement;
      if (!supportsGutter) {
        const gap = Math.max(0, win.innerWidth - getLayoutViewportWidth(win, doc));
        if (gap > 0) {
          root.style.setProperty(SCROLLBAR_GAP_VAR, `${gap}px`);
          root.classList.add(DOCUMENT_SCROLL_LOCKED_FALLBACK_CLASS);
        }
      }
      root.classList.add(DOCUMENT_SCROLL_LOCKED_CLASS);
      if (iosWebKit) {
        detachIosGuard = attachIosTouchScrollGuard(win, doc);
      }
    }

    syncScrimClass(doc);

    let released = false;
    return () => {
      if (released) return;
      released = true;
      activeLocks.delete(token);
      scrimLocks.delete(token);
      syncScrimClass(doc);

      if (activeLocks.size === 0) {
        const root = doc.documentElement;
        root.classList.remove(
          DOCUMENT_SCROLL_LOCKED_CLASS,
          DOCUMENT_SCROLL_LOCKED_FALLBACK_CLASS,
          DOCUMENT_SCROLL_LOCKED_SCRIM_CLASS,
        );
        root.style.removeProperty(SCROLLBAR_GAP_VAR);
        detachIosGuard?.();
        detachIosGuard = null;
      }
    };
  };

  return {
    acquire,
    getActiveCount: () => activeLocks.size,
  };
};

/** 替换 Vuetify 默认的 fixed/offset 阻塞策略，复用 html 永久稳槽实现零横移引用计数锁滚。 */
export const createMoelianScrollLockStrategy = (
  controller: DocumentScrollLockController = createDocumentScrollLockController(),
): ScrollStrategyFunction => {
  const containedLocks = new WeakMap<HTMLElement, { count: number; prevOverflowY: string }>();

  return (data, props) => {
    if (typeof document === 'undefined') return;

    const offsetParent = data.root.value?.offsetParent;
    if (
      props.contained &&
      offsetParent instanceof HTMLElement &&
      offsetParent !== document.documentElement &&
      offsetParent !== document.body
    ) {
      const entry = containedLocks.get(offsetParent);
      if (entry) {
        entry.count += 1;
      } else {
        containedLocks.set(offsetParent, {
          count: 1,
          prevOverflowY: offsetParent.style.overflowY,
        });
        offsetParent.style.overflowY = 'hidden';
      }
      let released = false;
      onScopeDispose(() => {
        if (released) return;
        released = true;
        const current = containedLocks.get(offsetParent);
        if (!current) return;
        current.count -= 1;
        if (current.count <= 0) {
          offsetParent.style.overflowY = current.prevOverflowY;
          containedLocks.delete(offsetParent);
        }
      });
      return;
    }

    const release = controller.acquire({ hasScrim: resolveHasScrim(props) });
    onScopeDispose(release);
  };
};
