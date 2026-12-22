Pick a scenario, set up the flaky server, and send requests. The server is a function with
`fetch`'s signature passed to `createFetch({ fetch })`: it runs in this page, so nothing leaves
your browser. Its failures, slow answers and latencies come from a seeded random generator; **New
seed** gives a different sequence. Each tab sets the server up for its scenario; change anything
while it runs. The log shows the events promisepilot emits, newest first.

## Retries

Half of the requests fail with 503 and a few are slower than the 2 s timeout. Every failed or slow
attempt is retried with exponential backoff and full jitter, up to 3 times; the log shows each
attempt, its status and the backoff before the next one. Set the failure status to "network error"
to see `TypeError`s retried, and the failure rate to 90 % to see calls run out of retries: a status
resolves with the last response, a network error rejects with `RetryError`.

## Retry-After

Half of the requests fail with 429 and `Retry-After: 2`. The header replaces the backoff, so every
`backoff` wait in the log is 2000 ms. Change the header to 1 or 5 seconds and the waits follow.

## Hedging

One request in ten is slow (1 s). `hedged` sends a second request when the first one is slower than
the p95 of recent calls (50 ms until 20 calls are recorded), and aborts the one that loses. The log
has one fetch operation per request, so a hedged call shows two, one of them ending `aborted`.

## Circuit breaker

The server is down: every request fails. After 5 failures in a row the breaker opens
(`breaker → open`) and rejects calls at once with `BreakerOpenError`, whose `retryAfter` says when
it will try again, without sending anything. After 5 s it lets one trial through
(`breaker → half-open`): it fails and the breaker opens again. Turn the outage off and the next
trial closes it.
