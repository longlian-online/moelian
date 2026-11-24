import Redis from 'ioredis';
import logger from '~/server/lib/winston';

// 按地址复用惰性连接，避免每个请求都创建客户端。
const clients = new Map<string, Redis>();

export function getEmailCodeRedisClient(redisUrl: string): Redis {
  let client = clients.get(redisUrl);
  if (!client) {
    client = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
    // 错误可能包含连接凭据，只记录固定提示。
    client.on('error', () => logger.warn('登录 Redis 连接不可用'));
    clients.set(redisUrl, client);
  }
  return client;
}
