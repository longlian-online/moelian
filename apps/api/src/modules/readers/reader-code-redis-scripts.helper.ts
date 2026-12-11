export const RESERVE_READER_CODE = `
  local remaining = redis.call('PTTL', KEYS[1])
  if remaining > tonumber(ARGV[3]) - tonumber(ARGV[4])
    or redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
  redis.call('HSET', KEYS[1], 'id', ARGV[1], 'code_hash', ARGV[2], 'attempts', 0)
  redis.call('PEXPIRE', KEYS[1], ARGV[3])
  return 1
`;

export const RELEASE_READER_CODE = `
  if redis.call('HGET', KEYS[1], 'id') ~= ARGV[1] then return 0 end
  return redis.call('DEL', KEYS[1])
`;

export const CLAIM_READER_CODE = `
  if redis.call('HGET', KEYS[1], 'id') ~= ARGV[1]
    or redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
  if tonumber(redis.call('HGET', KEYS[1], 'attempts')) >= tonumber(ARGV[2]) then return 0 end
  if ARGV[3] == '0' then
    redis.call('HINCRBY', KEYS[1], 'attempts', 1)
    return 0
  end
  redis.call('SET', KEYS[2], ARGV[4], 'PX', ARGV[5])
  return 1
`;

export const SETTLE_READER_CODE = `
  if redis.call('GET', KEYS[2]) ~= ARGV[1] then return 0 end
  if ARGV[2] == '1' and redis.call('HGET', KEYS[1], 'id') == ARGV[3] then
    redis.call('DEL', KEYS[1])
  end
  return redis.call('DEL', KEYS[2])
`;
