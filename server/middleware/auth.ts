export default defineEventHandler(async (event) => {
  const path = event.path;
  const privateRoute: Array<string> = useRuntimeConfig(event).privateRoute;

  if (
    privateRoute.some((prefix: string) => {
      return path.startsWith(prefix);
    })
  ) {
    const userSession: unknown = await getUserSession(event);
    const hasUser =
      typeof userSession === 'object' &&
      userSession !== null &&
      'user' in userSession &&
      Boolean(userSession.user);
    if (!hasUser) {
      return {
        code: 40001,
        message: '请先登录',
      };
    }
  }
  return undefined;
});
