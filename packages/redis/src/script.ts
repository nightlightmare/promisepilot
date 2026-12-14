/**
 * The sliding-window log (ADR 34), one sorted set per key: `KEYS[1]` is the key, `ARGV` are
 * `limit` and `interval` (ms). On the server clock (`TIME`, in µs), drops starts older than
 * `interval`; with fewer than `limit` left, adds one (score and member: the time in µs, the member
 * made unique by the count, which grows within one µs), sets `PEXPIRE` to `interval` and returns
 * `0`; else returns the ms until the start `limit` places from the newest expires, rounded up.
 * Numbers go to Redis through `%.17g`, so µs timestamps keep every digit.
 */
export const SCRIPT = `local t=redis.call('TIME')
local now=t[1]*1e6+t[2]
local k=KEYS[1]
local limit=tonumber(ARGV[1])
local w=ARGV[2]*1000
local f='%.17g'
redis.call('ZREMRANGEBYSCORE',k,'-inf',string.format(f,now-w))
local n=redis.call('ZCARD',k)
if n<limit then
local s=string.format(f,now)
redis.call('ZADD',k,s,s..':'..n)
redis.call('PEXPIRE',k,math.ceil(ARGV[2]))
return 0
end
local i=n-limit
return math.ceil((redis.call('ZRANGE',k,i,i,'WITHSCORES')[2]+w-now)/1000)`

/** SHA-1 of `SCRIPT`, for `EVALSHA` (a unit test checks it). */
export const SHA = '074131447a5840f87808689b4fb191a094536dbd'
