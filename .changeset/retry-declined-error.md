---
'promisepilot': minor
---

`retry`: when `shouldRetry` returns `false`, the run now rejects with that attempt's own error, as `p-retry` does. `RetryError` is only used when every allowed attempt failed.
