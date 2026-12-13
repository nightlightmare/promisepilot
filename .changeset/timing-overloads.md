---
'promisepilot': minor
---

`debounceAsync`, `throttleAsync` and `latest` accept functions that take no `AbortSignal`: `debounceAsync(async (q: string) => …, 300)` now compiles, and a function without parameters gives a wrapper of `()` instead of `(...args: unknown[])`. Functions with optional or rest parameters still have to declare the signal as their last parameter. Type-level change only.
