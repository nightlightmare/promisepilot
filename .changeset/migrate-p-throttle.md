---
"@promisepilot/migrate": minor
---

`p-throttle` pass (`--only p-throttle`): `const throttle = pThrottle({ limit, interval })` becomes
`createLimiter({ rate: { limit, interval } })` and every `throttle(fn)` becomes
`throttle.wrap(fn)`, so the functions one throttle wrapped still share one budget; inline
`pThrottle(opts)(fn)` becomes `createLimiter({ rate: … }).wrap(fn)`. `strict` is dropped (the
window always slides; the summary explains the difference). A throttle with `signal`, `onDelay`,
`weight`, options that are not a literal, a literal `limit`/`interval` `createLimiter` rejects, or
used other than as `throttle(fn)` stays as it was with a TODO; `.isEnabled`, `.queueSize` and
`.abort` on a throttled function get a TODO at the use.
