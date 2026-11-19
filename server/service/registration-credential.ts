import { createHash, randomBytes } from 'node:crypto';
import { getEmailCodeRedisClient } from './email-code-rate-limit';

export const registrationCredentialTtl = 600;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const key = (credential: string) => `moelian:register:credential:${digest(credential)}`;

export async function issueRegistrationCredential(email: string, redisUrl: string): Promise<string> {
  const credential = randomBytes(32).toString('hex');
  await getEmailCodeRedisClient(redisUrl).set(key(credential), digest(email), 'EX', registrationCredentialTtl);
  return credential;
}

export async function acquireRegistrationCredential(email: string, credential: string, redisUrl: string): Promise<string | null> {
  const owner = randomBytes(32).toString('hex');
  const result = await getEmailCodeRedisClient(redisUrl).eval(
    `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
     local ttl = redis.call('PTTL', KEYS[1])
     if ttl <= 0 then return 0 end
     if not redis.call('SET', KEYS[2], ARGV[2], 'PX', ttl, 'NX') then return 0 end
     return 1`,
    2, key(credential), `${key(credential)}:lock`, digest(email), owner,
  );
  return result === 1 ? owner : null;
}

export async function finishRegistrationCredential(credential: string, owner: string, success: boolean, redisUrl: string): Promise<void> {
  await getEmailCodeRedisClient(redisUrl).eval(
    `if redis.call('GET', KEYS[2]) ~= ARGV[1] then return 0 end
     if ARGV[2] == '1' then redis.call('DEL', KEYS[1]) end
     return redis.call('DEL', KEYS[2])`,
    2, key(credential), `${key(credential)}:lock`, owner, success ? '1' : '0',
  );
}
