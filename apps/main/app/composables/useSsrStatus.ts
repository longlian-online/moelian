export const syncSsrResponseStatus = (statusCode: number) => {
  if (!import.meta.server) return;
  const requestEvent = useRequestEvent();
  if (requestEvent) {
    setResponseStatus(requestEvent, statusCode);
  }
};
