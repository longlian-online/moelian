import { render } from 'vue';
import { VTooltip } from 'vuetify/components';

interface TooltipElement extends HTMLElement {
  _tooltipVnode?: VNode;
  _tooltipContainer?: HTMLDivElement;
}

type TooltipLocation = NonNullable<InstanceType<typeof VTooltip>['$props']['location']>;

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

export default defineNuxtPlugin((nuxtApp) => {
  nuxtApp.vueApp.directive<TooltipElement, string | undefined, string, string>('tooltip', {
    mounted(el, binding) {
      const text = binding.value;
      if (!text) return;

      const container = document.createElement('div');

      const vnode = h(
        VTooltip,
        {
          activator: el,
          location: resolveLocation(binding.arg),
          eager: true,
          maxWidth: '400px',
          // 须与 app.vue 中的 :global(.custom-tooltip-box) 样式选择器一致。
          contentClass: 'custom-tooltip-box',
        },
        {
          default: () => text,
        },
      );

      vnode.appContext = nuxtApp.vueApp._context;
      render(vnode, container);

      el._tooltipVnode = vnode;
      el._tooltipContainer = container;
    },

    updated(el, binding) {
      if (el._tooltipContainer && binding.value !== binding.oldValue) {
        const text = binding.value;
        if (!text) {
          render(null, el._tooltipContainer);
          return;
        }

        const vnode = h(
          VTooltip,
          {
            activator: el,
            location: resolveLocation(binding.arg),
            eager: true,
            maxWidth: '400px',
            contentClass: 'custom-tooltip-box',
          },
          {
            default: () => text,
          },
        );
        vnode.appContext = nuxtApp.vueApp._context;
        render(vnode, el._tooltipContainer);
        el._tooltipVnode = vnode;
      }
    },

    unmounted(el) {
      if (el._tooltipContainer) {
        render(null, el._tooltipContainer);
        el._tooltipContainer.remove();
      }
    },
  });
});
