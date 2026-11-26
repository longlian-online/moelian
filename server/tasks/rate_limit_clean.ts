import { cleanExpiredRateLimits } from '#server/repository/rate-limit';

export default defineTask({
  meta: { name: 'rate_limit_clean', description: '清理已过期的限流计数' },
  async run() {
    return { result: await cleanExpiredRateLimits() };
  },
});
