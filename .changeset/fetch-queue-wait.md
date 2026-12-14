---
'promisepilot': patch
---

`createFetch` no longer reports a `queue` wait when no `limiter` is set (a clock tick between two statements could produce one).
