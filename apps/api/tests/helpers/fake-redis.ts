import type { Redis } from 'ioredis';

export interface FakeRedisController {
  redis: Redis;
  clear: () => void;
  getTtl: (key: string) => number | undefined;
  hasKey: (key: string) => boolean;
  failNextCommand: (error: Error) => void;
  failNextPipelineStep: (error: Error) => void;
}

/** 构造覆盖动态配置与推荐模块所需 String / Hash / Set / ZSet / Pipeline 语义的内存 Redis 桩。 */
export const createFakeRedis = (): FakeRedisController => {
  const strings = new Map<string, string>();
  const hashes = new Map<string, Map<string, string>>();
  const sets = new Map<string, Set<string>>();
  const sortedSets = new Map<string, Map<string, number>>();
  const ttlByKey = new Map<string, number>();

  let nextCommandError: Error | null = null;
  let nextPipelineStepError: Error | null = null;

  const consumeCommandError = (): void => {
    if (nextCommandError) {
      const err = nextCommandError;
      nextCommandError = null;
      throw err;
    }
  };

  const deleteKeySync = (key: string): number => {
    const existed = strings.has(key) || hashes.has(key) || sets.has(key) || sortedSets.has(key);
    strings.delete(key);
    hashes.delete(key);
    sets.delete(key);
    sortedSets.delete(key);
    ttlByKey.delete(key);
    return existed ? 1 : 0;
  };

  const zaddSync = (key: string, args: Array<string | number>): number => {
    let map = sortedSets.get(key);
    if (!map) {
      map = new Map();
      sortedSets.set(key, map);
    }
    let added = 0;
    for (let i = 0; i + 1 < args.length; i += 2) {
      const score = Number(args[i]);
      const member = String(args[i + 1]);
      if (!map.has(member)) added += 1;
      map.set(member, score);
    }
    return added;
  };

  const hsetSync = (key: string, fields: Record<string, string>): number => {
    let map = hashes.get(key);
    if (!map) {
      map = new Map();
      hashes.set(key, map);
    }
    let added = 0;
    for (const [field, value] of Object.entries(fields)) {
      if (!map.has(field)) added += 1;
      map.set(field, value);
    }
    return added;
  };

  const saddSync = (key: string, members: Array<string>): number => {
    let set = sets.get(key);
    if (!set) {
      set = new Set();
      sets.set(key, set);
    }
    let added = 0;
    for (const member of members) {
      if (!set.has(member)) {
        set.add(member);
        added += 1;
      }
    }
    return added;
  };

  const zremrangebyscoreSync = (
    key: string,
    minRaw: string | number,
    maxRaw: string | number,
  ): number => {
    const map = sortedSets.get(key);
    if (!map) return 0;
    const min = minRaw === '-inf' ? Number.NEGATIVE_INFINITY : Number(minRaw);
    const max = maxRaw === '+inf' ? Number.POSITIVE_INFINITY : Number(maxRaw);
    let removed = 0;
    for (const [member, score] of map.entries()) {
      if (score >= min && score <= max) {
        map.delete(member);
        removed += 1;
      }
    }
    return removed;
  };

  const expireSync = (key: string, seconds: number): number => {
    const exists = strings.has(key) || hashes.has(key) || sets.has(key) || sortedSets.has(key);
    if (!exists) return 0;
    ttlByKey.set(key, seconds);
    return 1;
  };

  const renameSync = (fromKey: string, toKey: string): 'OK' => {
    const hasFrom =
      strings.has(fromKey) || hashes.has(fromKey) || sets.has(fromKey) || sortedSets.has(fromKey);
    if (!hasFrom) {
      throw new Error('ERR no such key');
    }
    deleteKeySync(toKey);
    const str = strings.get(fromKey);
    if (str !== undefined) strings.set(toKey, str);
    const hash = hashes.get(fromKey);
    if (hash) hashes.set(toKey, new Map(hash));
    const set = sets.get(fromKey);
    if (set) sets.set(toKey, new Set(set));
    const zset = sortedSets.get(fromKey);
    if (zset) sortedSets.set(toKey, new Map(zset));
    const ttl = ttlByKey.get(fromKey);
    if (ttl !== undefined) ttlByKey.set(toKey, ttl);
    deleteKeySync(fromKey);
    return 'OK';
  };

  const impl = {
    get: async (key: string): Promise<string | null> => {
      consumeCommandError();
      return strings.get(key) ?? null;
    },
    set: async (key: string, value: string, mode?: string, ttlSec?: number): Promise<'OK'> => {
      consumeCommandError();
      deleteKeySync(key);
      strings.set(key, value);
      if (mode === 'EX' && typeof ttlSec === 'number') {
        ttlByKey.set(key, ttlSec);
      }
      return 'OK';
    },
    del: async (key: string): Promise<number> => {
      consumeCommandError();
      return deleteKeySync(key);
    },
    zrevrange: async (
      key: string,
      start: number,
      stop: number,
      withScores?: string,
    ): Promise<Array<string>> => {
      consumeCommandError();
      const map = sortedSets.get(key);
      if (!map) return [];
      const sorted = [...map.entries()].toSorted((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]));
      const endIndex = stop < 0 ? sorted.length + stop + 1 : stop + 1;
      const sliced = sorted.slice(start, endIndex);
      if (withScores === 'WITHSCORES') {
        return sliced.flatMap(([member, score]) => [member, String(score)]);
      }
      return sliced.map(([member]) => member);
    },
    zrangebyscore: async (
      key: string,
      minRaw: string | number,
      maxRaw: string | number,
    ): Promise<Array<string>> => {
      consumeCommandError();
      const map = sortedSets.get(key);
      if (!map) return [];
      const min = minRaw === '-inf' ? Number.NEGATIVE_INFINITY : Number(minRaw);
      const max = maxRaw === '+inf' ? Number.POSITIVE_INFINITY : Number(maxRaw);
      return [...map.entries()]
        .filter(([, score]) => score >= min && score <= max)
        .toSorted((a, b) => a[1] - b[1])
        .map(([member]) => member);
    },
    hgetall: async (key: string): Promise<Record<string, string>> => {
      consumeCommandError();
      const map = hashes.get(key);
      if (!map) return {};
      return Object.fromEntries(map.entries());
    },
    smembers: async (key: string): Promise<Array<string>> => {
      consumeCommandError();
      const set = sets.get(key);
      return set ? [...set] : [];
    },
    pipeline: () => {
      const ops: Array<() => unknown> = [];
      const chain = {
        del: (key: string) => {
          ops.push(() => deleteKeySync(key));
          return chain;
        },
        zadd: (key: string, ...args: Array<string | number>) => {
          ops.push(() => zaddSync(key, args));
          return chain;
        },
        zremrangebyscore: (key: string, min: string | number, max: string | number) => {
          ops.push(() => zremrangebyscoreSync(key, min, max));
          return chain;
        },
        hset: (key: string, fields: Record<string, string>) => {
          ops.push(() => hsetSync(key, fields));
          return chain;
        },
        sadd: (key: string, ...members: Array<string>) => {
          ops.push(() => saddSync(key, members));
          return chain;
        },
        expire: (key: string, seconds: number) => {
          ops.push(() => expireSync(key, seconds));
          return chain;
        },
        rename: (fromKey: string, toKey: string) => {
          ops.push(() => renameSync(fromKey, toKey));
          return chain;
        },
        exec: async (): Promise<Array<[Error | null, unknown]>> => {
          consumeCommandError();
          if (nextPipelineStepError) {
            const err = nextPipelineStepError;
            nextPipelineStepError = null;
            return [[err, null]];
          }
          return ops.map((op) => {
            try {
              return [null, op()];
            } catch (error: unknown) {
              return [error instanceof Error ? error : new Error(String(error)), null];
            }
          });
        },
      };
      return chain;
    },
  };

  return {
    redis: impl as unknown as Redis,
    clear: () => {
      strings.clear();
      hashes.clear();
      sets.clear();
      sortedSets.clear();
      ttlByKey.clear();
      nextCommandError = null;
      nextPipelineStepError = null;
    },
    getTtl: (key: string) => ttlByKey.get(key),
    hasKey: (key: string) =>
      strings.has(key) || hashes.has(key) || sets.has(key) || sortedSets.has(key),
    failNextCommand: (error: Error) => {
      nextCommandError = error;
    },
    failNextPipelineStep: (error: Error) => {
      nextPipelineStepError = error;
    },
  };
};
