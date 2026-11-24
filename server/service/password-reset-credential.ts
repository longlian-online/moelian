import { createHash, randomBytes } from 'node:crypto';
import { getEmailCodeRedisClient } from '~/server/lib/redis';

export const resetCredentialTtl = 600;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const key = (credential: string) => `moelian:reset:credential:${digest(credential)}`;
type ReaderVersion = { id: number; session_version: number };

export async function issueResetCredential(email: string, reader: ReaderVersion, redisUrl: string) {
  const credential = randomBytes(32).toString('hex');
  const value = JSON.stringify({ identity: digest(email), readerId: reader.id, sessionVersion: reader.session_version });
  await getEmailCodeRedisClient(redisUrl).set(key(credential), value, 'EX', resetCredentialTtl);
  return credential;
}

export async function acquireResetCredential(email: string, credential: string, redisUrl: string) {
  const owner = randomBytes(32).toString('hex');
  const value = await getEmailCodeRedisClient(redisUrl).eval(
    `local value = redis.call('GET', KEYS[1])
     if not value then return false end
     local data = cjson.decode(value)
     if data.identity ~= ARGV[1] then return false end
     local ttl = redis.call('PTTL', KEYS[1])
     if ttl <= 0 then return false end
     if not redis.call('SET', KEYS[2], ARGV[2], 'PX', ttl, 'NX') then return false end
     return value`,
    2, key(credential), `${key(credential)}:lock`, digest(email), owner,
  );
  if (typeof value !== 'string') return null;
  const data: unknown = JSON.parse(value);
  if (!data || typeof data !== 'object' || !('readerId' in data) || !('sessionVersion' in data)
    || typeof data.readerId !== 'number' || !Number.isSafeInteger(data.readerId) || data.readerId <= 0
    || typeof data.sessionVersion !== 'number' || !Number.isSafeInteger(data.sessionVersion) || data.sessionVersion < 0) return null;
  return { owner, readerId: data.readerId, sessionVersion: data.sessionVersion };
}

export async function finishResetCredential(credential: string, owner: string, success: boolean, redisUrl: string) {
  await getEmailCodeRedisClient(redisUrl).eval(
    `if redis.call('GET', KEYS[2]) ~= ARGV[1] then return 0 end
     if ARGV[2] == '1' then redis.call('DEL', KEYS[1]) end
     return redis.call('DEL', KEYS[2])`,
    2, key(credential), `${key(credential)}:lock`, owner, success ? '1' : '0',
  );
}
