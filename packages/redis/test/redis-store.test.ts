import { createDistributedLimiter } from 'promisepilot/distributed'
import { describe, expect, it } from 'vitest'
import { redisStore } from '../src/index'
import { SCRIPT, SHA } from '../src/script'

/** One recorded client call: the method name and its arguments. */
type Call = [method: string, ...args: unknown[]]

/** What a fake server does with a script call: a reply, or an error to throw. */
type Reply = (call: Call) => unknown

const noscript = (message: string): Reply => {
  let loaded = false
  return ([method]) => {
    if (method.toLowerCase() === 'evalsha' && !loaded) throw new Error(message)
    loaded = true
    return 0
  }
}

/** node-redis v4/v5: `evalSha(sha, { keys, arguments })` and `eval(script, { keys, arguments })`. */
function nodeRedis(reply: Reply = () => 0) {
  const calls: Call[] = []
  const call = async (...c: Call) => (calls.push(c), reply(c))
  return {
    calls,
    client: {
      evalSha: (sha: string, opts: { keys: string[]; arguments: string[] }) =>
        call('evalSha', sha, opts),
      eval: (script: string, opts: { keys: string[]; arguments: string[] }) =>
        call('eval', script, opts),
      // A lower-case alias must not make it look like @upstash/redis.
      evalsha: () => call('wrong'),
    },
  }
}

/** ioredis / iovalkey: positional `evalsha(sha, numKeys, ...keys, ...args)`, and `defineCommand`. */
function ioredis(reply: Reply = () => 0) {
  const calls: Call[] = []
  const call = async (...c: Call) => (calls.push(c), reply(c))
  return {
    calls,
    client: {
      defineCommand: () => call('defineCommand'),
      evalsha: (sha: string, numKeys: number | string, ...rest: (string | number)[]) =>
        call('evalsha', sha, numKeys, ...rest),
      eval: (script: string, numKeys: number | string, ...rest: (string | number)[]) =>
        call('eval', script, numKeys, ...rest),
    },
  }
}

/** `@upstash/redis` and wrapped clients: `evalsha(sha, keys, args)` and `eval(script, keys, args)`. */
function upstash(reply: Reply = () => 0) {
  const calls: Call[] = []
  const call = async (...c: Call) => (calls.push(c), reply(c))
  return {
    calls,
    client: {
      evalsha: (sha: string, keys: string[], args: unknown[]) => call('evalsha', sha, keys, args),
      eval: (script: string, keys: string[], args: unknown[]) => call('eval', script, keys, args),
    },
  }
}

const rule = { limit: 5, interval: 1000 }

describe('the script', () => {
  it('SHA is the SHA-1 of SCRIPT', async () => {
    const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(SCRIPT))
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
    expect(SHA).toBe(hex)
  })

  it('touches one key only (Redis Cluster)', () => {
    expect(SCRIPT.match(/KEYS\[\d+\]/g)).toEqual(['KEYS[1]'])
  })

  it('reads the server clock and keeps a sliding-window log in a sorted set', () => {
    for (const command of ['TIME', 'ZREMRANGEBYSCORE', 'ZCARD', 'ZADD', 'PEXPIRE', 'ZRANGE'])
      expect(SCRIPT).toContain(`'${command}'`)
  })
})

describe('redisStore: client shapes', () => {
  it('node-redis: evalSha with { keys, arguments }', async () => {
    const { client, calls } = nodeRedis()
    expect(await redisStore(client).take('k', rule)).toBe(0)
    expect(calls).toEqual([['evalSha', SHA, { keys: ['k'], arguments: ['5', '1000'] }]])
  })

  it('ioredis: positional evalsha with one key, without defining a command', async () => {
    const { client, calls } = ioredis()
    expect(await redisStore(client).take('k', rule)).toBe(0)
    expect(calls).toEqual([['evalsha', SHA, 1, 'k', '5', '1000']])
  })

  it('upstash: evalsha(sha, keys, args)', async () => {
    const { client, calls } = upstash()
    expect(await redisStore(client).take('k', rule)).toBe(0)
    expect(calls).toEqual([['evalsha', SHA, ['k'], ['5', '1000']]])
  })

  it('passes a fractional interval as is', async () => {
    const { client, calls } = upstash()
    await redisStore(client).take('k', { limit: 1, interval: 0.5 })
    expect(calls).toEqual([['evalsha', SHA, ['k'], ['1', '0.5']]])
  })

  it.each([
    ['a number', 1500, 1500],
    ['a string', '42', 42],
  ])('resolves the wait the server returns as %s', async (_, reply, wait) => {
    const { client } = upstash(() => reply)
    expect(await redisStore(client).take('k', rule)).toBe(wait)
  })
})

describe('redisStore: NOSCRIPT', () => {
  const messages = {
    nodeRedis: 'NOSCRIPT No matching script.',
    ioredis: 'NOSCRIPT No matching script. Please use EVAL.',
    upstash: 'Command failed: NOSCRIPT No matching script. Please use EVAL.',
  }

  it('node-redis: falls back to eval, then uses evalSha again', async () => {
    const { client, calls } = nodeRedis(noscript(messages.nodeRedis))
    const store = redisStore(client)
    expect(await store.take('k', rule)).toBe(0)
    expect(await store.take('k', rule)).toBe(0)
    const opts = { keys: ['k'], arguments: ['5', '1000'] }
    expect(calls).toEqual([
      ['evalSha', SHA, opts],
      ['eval', SCRIPT, opts],
      ['evalSha', SHA, opts],
    ])
  })

  it('ioredis: falls back to eval', async () => {
    const { client, calls } = ioredis(noscript(messages.ioredis))
    expect(await redisStore(client).take('k', rule)).toBe(0)
    expect(calls).toEqual([
      ['evalsha', SHA, 1, 'k', '5', '1000'],
      ['eval', SCRIPT, 1, 'k', '5', '1000'],
    ])
  })

  it('upstash: falls back to eval', async () => {
    const { client, calls } = upstash(noscript(messages.upstash))
    expect(await redisStore(client).take('k', rule)).toBe(0)
    expect(calls).toEqual([
      ['evalsha', SHA, ['k'], ['5', '1000']],
      ['eval', SCRIPT, ['k'], ['5', '1000']],
    ])
  })

  it('resolves the wait eval returns', async () => {
    const { client } = upstash(([method]) => {
      if (method === 'evalsha') throw new Error(messages.upstash)
      return 250
    })
    expect(await redisStore(client).take('k', rule)).toBe(250)
  })
})

describe('redisStore: errors', () => {
  it('rejects with the client error, without retrying', async () => {
    const error = new Error('ECONNREFUSED')
    const { client, calls } = ioredis(() => {
      throw error
    })
    await expect(redisStore(client).take('k', rule)).rejects.toBe(error)
    expect(calls).toHaveLength(1)
  })

  it('rejects with a non-Error value as is', async () => {
    const { client } = nodeRedis(() => {
      throw 'down'
    })
    await expect(redisStore(client).take('k', rule)).rejects.toBe('down')
  })

  it('rejects with the eval error after NOSCRIPT', async () => {
    const error = new Error('ERR Error running script')
    const { client, calls } = upstash(([method]) => {
      throw method === 'evalsha' ? new Error('NOSCRIPT No matching script.') : error
    })
    await expect(redisStore(client).take('k', rule)).rejects.toBe(error)
    expect(calls.map(([method]) => method)).toEqual(['evalsha', 'eval'])
  })

  it('rejects when the client throws synchronously', async () => {
    const error = new TypeError('closed')
    const client = {
      evalsha: () => {
        throw error
      },
      eval: () => Promise.resolve(0),
    }
    await expect(redisStore(client).take('k', rule)).rejects.toBe(error)
  })
})

/** The Redis Cluster key slot (CRC16/XMODEM of the hash tag, or of the whole key, mod 16384). */
function slot(key: string): number {
  const open = key.indexOf('{')
  const close = open < 0 ? -1 : key.indexOf('}', open + 1)
  const tag = close > open + 1 ? key.slice(open + 1, close) : key
  let crc = 0
  for (const byte of new TextEncoder().encode(tag)) {
    crc ^= byte << 8
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : crc << 1
  }
  return crc % 16384
}

describe('redisStore: Redis Cluster', () => {
  it('slot() matches the Redis Cluster spec', () => {
    // From the Redis Cluster specification: CRC16("123456789") = 0x31C3.
    expect(slot('123456789')).toBe(0x31c3 % 16384)
    expect(slot('{user1000}.following')).toBe(slot('user1000'))
  })

  it('sends one key per call, so every call goes to one slot', async () => {
    const { client, calls } = ioredis()
    const limiter = createDistributedLimiter({
      store: redisStore(client),
      limit: 5,
      interval: 1000,
    })
    await Promise.all(['a', 'b', 'c'].map((key) => limiter.run(key, async () => key)))
    expect(calls.map((c) => c.slice(2, 4))).toEqual([
      [1, 'promisepilot:a'],
      [1, 'promisepilot:b'],
      [1, 'promisepilot:c'],
    ])
  })

  it('keeps a hash-tagged prefix, so all keys share one slot', async () => {
    const { client, calls } = nodeRedis()
    const limiter = createDistributedLimiter({
      store: redisStore(client),
      prefix: '{rate}:',
      limit: 5,
      interval: 1000,
    })
    await Promise.all(['a', 'b', 'user:42'].map((key) => limiter.run(key, async () => key)))
    const keys = calls.map(([, , opts]) => (opts as { keys: string[] }).keys)
    expect(keys).toEqual([['{rate}:a'], ['{rate}:b'], ['{rate}:user:42']])
    expect(new Set(keys.map(([key]) => slot(key!)))).toEqual(new Set([slot('rate')]))
  })
})
