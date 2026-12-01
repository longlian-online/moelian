export default defineWrappedResponseHandler(async (event) => {
  await clearUserSession(event);
  return;
});
