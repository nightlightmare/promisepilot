import type { RateRule, RateStore } from 'promisepilot/distributed'
import { SCRIPT, SHA } from './script'

/** node-redis v4/v5: camel-case `evalSha(sha, { keys, arguments })`. */
export interface NodeRedisClient {
  evalSha(sha: string, opts: { keys: string[]; arguments: string[] }): Promise<unknown>
  eval(script: string, opts: { keys: string[]; arguments: string[] }): Promise<unknown>
}

/** ioredis and iovalkey (recognised by `defineCommand`): `evalsha(sha, numKeys, ...keysAndArgs)`. */
export interface IoRedisClient {
  defineCommand(...args: never[]): unknown
  evalsha(sha: string, numKeys: number, ...keysAndArgs: string[]): Promise<unknown>
  eval(script: string, numKeys: number, ...keysAndArgs: string[]): Promise<unknown>
}

/** `@upstash/redis`, or any client wrapped to this shape: `evalsha(sha, keys, args)`. */
export interface KeysArgsClient {
  evalsha(sha: string, keys: string[], args: string[]): Promise<unknown>
  eval(script: string, keys: string[], args: string[]): Promise<unknown>
}

/** A client `redisStore` can call scripts with, detected by shape. */
export type RedisStoreClient = NodeRedisClient | IoRedisClient | KeysArgsClient

/**
 * A `RateStore` in Redis, Valkey or Upstash (ADR 34): one sorted set per key holding the last
 * `interval` ms of starts (a sliding-window log), updated atomically by one Lua script on the
 * server's clock. `EVALSHA` first, `EVAL` after a `NOSCRIPT` error. One key per call, so it works
 * with Redis Cluster; put a `{hash tag}` in the limiter's `prefix` to keep all keys on one slot.
 */
export function redisStore(client: RedisStoreClient): RateStore {
  const c = client as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>
  const send = (sha: 0 | 1, key: string, args: string[]) =>
    'evalSha' in client
      ? c[sha ? 'evalSha' : 'eval']!(sha ? SHA : SCRIPT, { keys: [key], arguments: args })
      : 'defineCommand' in client
        ? c[sha ? 'evalsha' : 'eval']!(sha ? SHA : SCRIPT, 1, key, ...args)
        : c[sha ? 'evalsha' : 'eval']!(sha ? SHA : SCRIPT, [key], args)
  return {
    async take(key: string, { limit, interval }: RateRule) {
      const args = [`${limit}`, `${interval}`]
      return Number(
        await send(1, key, args).catch((error: unknown) => {
          if (!/NOSCRIPT/.test((error as Error)?.message)) throw error
          return send(0, key, args)
        }),
      )
    },
  }
}
