interface CopyElement extends HTMLElement {
  _copyHandler?: (e: MouseEvent) => void;
}

export default defineNuxtPlugin((nuxtApp) => {
  nuxtApp.vueApp.directive<CopyElement, string | undefined>('copy', {
    mounted(el, binding) {
      const { copyText } = useClipboard();

      const handleCopy = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();

        const textToCopy =
          binding.value && binding.value.length > 0
            ? binding.value
            : el.innerText.length > 0
              ? el.innerText
              : el.textContent;

        if (textToCopy) {
          void copyText(textToCopy);
        }
      };

      el._copyHandler = handleCopy;

      el.addEventListener('contextmenu', handleCopy);
    },

    unmounted(el) {
      if (el._copyHandler) {
        el.removeEventListener('contextmenu', el._copyHandler);
      }
    },
  });
});
