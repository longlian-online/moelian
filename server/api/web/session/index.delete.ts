export default defineWrappedResponseHandler(async (event) => {
  const { user } = await getUserSession(event);
  // 共用会话 cookie；读者退出不能清除后来切换到的后台会话。
  if (user?.accountType === 'reader') await clearUserSession(event);
});
