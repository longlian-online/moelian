import { render } from 'vue';
import type { AppContext, MaybeRefOrGetter, ObjectDirective } from 'vue';
import { VTooltip } from 'vuetify/components';

type TooltipLocation = NonNullable<InstanceType<typeof VTooltip>['$props']['location']>;

interface TooltipEntry {
  text: string | undefined;
  arg: string | undefined;
  container?: HTMLDivElement;
}

const TOOLTIP_LOCATIONS: Record<string, TooltipLocation> = {
  top: 'top',
  bottom: 'bottom',
  left: 'left',
  right: 'right',
  start: 'start',
  end: 'end',
  center: 'center',
};

const resolveLocation = (arg: string | undefined): TooltipLocation => {
  if (arg && Object.hasOwn(TOOLTIP_LOCATIONS, arg)) {
    return TOOLTIP_LOCATIONS[arg] ?? 'bottom';
  }
  return 'bottom';
};

export const createTooltipDirective = (options: {
  appContext: AppContext;
  isEnabled: MaybeRefOrGetter<boolean>;
}): {
  directive: ObjectDirective<HTMLElement, string | undefined, string, string>;
  dispose: () => void;
} => {
  const entries = new WeakMap<HTMLElement, TooltipEntry>();
  const activeElements = new Set<HTMLElement>();

  const syncElement = (el: HTMLElement) => {
    const entry = entries.get(el);
    if (!entry) return;

    if (!toValue(options.isEnabled) || !entry.text) {
      if (entry.container) {
        render(null, entry.container);
      }
      return;
    }

    entry.container ??= document.createElement('div');

    const vnode = h(
      VTooltip,
      {
        activator: el,
        location: resolveLocation(entry.arg),
        eager: true,
        maxWidth: '400px',
        // 须与 app.vue 中的 :global(.custom-tooltip-box) 样式选择器一致。
        contentClass: 'custom-tooltip-box',
      },
      {
        default: () => entry.text,
      },
    );

    vnode.appContext = options.appContext;
    render(vnode, entry.container);
  };

  const stopWatch =
    typeof document !== 'undefined'
      ? watch(
          () => toValue(options.isEnabled),
          () => {
            for (const el of activeElements) {
              syncElement(el);
            }
          },
        )
      : undefined;

  const unmountElement = (el: HTMLElement) => {
    activeElements.delete(el);
    const entry = entries.get(el);
    if (entry?.container) {
      render(null, entry.container);
      entry.container.remove();
    }
    entries.delete(el);
  };

  const directive: ObjectDirective<HTMLElement, string | undefined, string, string> = {
    mounted(el, binding) {
      entries.set(el, { text: binding.value, arg: binding.arg });
      activeElements.add(el);
      syncElement(el);
    },

    updated(el, binding) {
      const entry = entries.get(el);
      if (entry && entry.text === binding.value && entry.arg === binding.arg) return;
      if (entry) {
        entry.text = binding.value;
        entry.arg = binding.arg;
      } else {
        entries.set(el, { text: binding.value, arg: binding.arg });
        activeElements.add(el);
      }
      syncElement(el);
    },

    unmounted(el) {
      unmountElement(el);
    },
  };

  const dispose = () => {
    stopWatch?.();
    for (const el of activeElements) {
      unmountElement(el);
    }
  };

  return { directive, dispose };
};
