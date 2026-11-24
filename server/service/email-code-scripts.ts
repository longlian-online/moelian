// 原子检查冷却并抢占预留，防止并发发信。
// KEYS: 冷却键、预留键；ARGV: 预留秒数、令牌；返回 0 表示成功，1 表示冷却或已有预留。
export const reserveScript = `if redis.call('EXISTS', KEYS[1]) == 1 then return 1 end
     if redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[1], 'NX') == false then return 1 end
     return 0`;

// 仅由预留者同时设置冷却和有效标记，避免旧请求覆盖新状态。
// KEYS: 冷却键、有效键、预留键；ARGV: 冷却秒数、有效秒数、令牌；返回 1 表示提交，0 表示预留不匹配。
export const commitScript = `if redis.call('GET', KEYS[3]) ~= ARGV[3] then return 0 end
     redis.call('SET', KEYS[1], '1', 'EX', ARGV[1])
     redis.call('SET', KEYS[2], '1', 'EX', ARGV[2])
     redis.call('DEL', KEYS[3])
     return 1`;

// 原子比较并删除，避免误删后续请求的预留。
// KEYS: 预留键；ARGV: 令牌；返回 1 表示已删除，0 表示未匹配。
export const releaseScript = `if redis.call('GET', KEYS[1]) == ARGV[1] then
       return redis.call('DEL', KEYS[1])
     end
     return 0`;
