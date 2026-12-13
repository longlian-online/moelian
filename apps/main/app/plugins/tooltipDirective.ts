import { render } from 'vue';
import type { AppContext } from 'vue';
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

const renderTooltip = (
  el: TooltipElement,
  text: string | undefined,
  arg: string | undefined,
  appContext: AppContext,
) => {
  if (!text) {
    if (el._tooltipContainer) {
      render(null, el._tooltipContainer);
    }
    el._tooltipVnode = undefined;
    return;
  }

  el._tooltipContainer ??= document.createElement('div');

  const vnode = h(
    VTooltip,
    {
      activator: el,
      location: resolveLocation(arg),
      eager: true,
      maxWidth: '400px',
      // 须与 app.vue 中的 :global(.custom-tooltip-box) 样式选择器一致。
      contentClass: 'custom-tooltip-box',
    },
    {
      default: () => text,
    },
  );

  vnode.appContext = appContext;
  render(vnode, el._tooltipContainer);
  el._tooltipVnode = vnode;
};

export default defineNuxtPlugin((nuxtApp) => {
  nuxtApp.vueApp.directive<TooltipElement, string | undefined, string, string>('tooltip', {
    mounted(el, binding) {
      renderTooltip(el, binding.value, binding.arg, nuxtApp.vueApp._context);
    },

    updated(el, binding) {
      if (binding.value !== binding.oldValue) {
        renderTooltip(el, binding.value, binding.arg, nuxtApp.vueApp._context);
      }
    },

    unmounted(el) {
      if (el._tooltipContainer) {
        render(null, el._tooltipContainer);
        el._tooltipContainer.remove();
        el._tooltipContainer = undefined;
        el._tooltipVnode = undefined;
      }
    },
  });
});
