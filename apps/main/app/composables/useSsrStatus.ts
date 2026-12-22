import type { MaybeRefOrGetter } from 'vue';

export const useSsrStatus = (statusCode: MaybeRefOrGetter<number>) => {
  if (!import.meta.server) return;
  const requestEvent = useRequestEvent();
  if (requestEvent) {
    setResponseStatus(requestEvent, toValue(statusCode));
  }
};
