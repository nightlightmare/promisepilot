# @promisepilot/migrate

[![npm](https://img.shields.io/npm/v/@promisepilot/migrate)](https://www.npmjs.com/package/@promisepilot/migrate)
[![license](https://img.shields.io/npm/l/@promisepilot/migrate)](https://github.com/nightlightmare/promisepilot/blob/main/LICENSE)

A codemod that moves code from `p-retry`, `p-limit`, `p-throttle` and `p-debounce` to
[promisepilot](https://github.com/nightlightmare/promisepilot#readme).
It rewrites a construct only when the result behaves the same; everything
else stays as it was, with a `// TODO(promisepilot-migrate): …` comment that says what differs and
what to do. It never changes behaviour silently.

```sh
npx @promisepilot/migrate src
```

Commit your work first: the codemod refuses to write to a git tree with uncommitted changes, so
you can review its diff and revert it. Then install promisepilot, run your formatter and type
checker, and resolve the TODOs. The summary at the end lists them with `file:line`.

```sh
npx @promisepilot/migrate --dry src    # see what would change, write nothing
npx @promisepilot/migrate --print src/search.ts   # print the result instead of writing it
```

Node 20 or newer. Built on [jscodeshift](https://github.com/facebook/jscodeshift), its only
dependency (downloaded once by `npx`).

## Options

`promisepilot-migrate [options] [paths...]`: paths are files or directories, default `.`.

| Option                    | Meaning                                                                                                                                                                    |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-d`, `--dry`             | Change nothing; report what would change.                                                                                                                                  |
| `-p`, `--print`           | Print the transformed sources instead of writing them (implies `--dry`).                                                                                                   |
| `--only <list>`           | Comma-separated subset of `p-retry,p-limit,p-throttle,p-debounce`.                                                                                                         |
| `--parser <name>`         | Force a parser for every file: `babel`, `ts`, `tsx` or `flow`. Default: by extension (`.ts`/`.mts`/`.cts` → `ts`, `.tsx` → `tsx`, else `babel`, which reads JSX and Flow). |
| `--extensions <list>`     | File extensions to process. Default `js,jsx,mjs,cjs,ts,tsx,mts,cts`.                                                                                                       |
| `--ignore-pattern <glob>` | Skip matching files; repeatable. `node_modules` and the files the working directory's `.gitignore` lists are always skipped.                                               |
| `--run-in-band`           | Run in one process (for debugging).                                                                                                                                        |
| `--force`                 | Run on a git tree with uncommitted changes.                                                                                                                                |
| `--silent`                | No progress lines, only the summary.                                                                                                                                       |
| `-h`, `--help`            | Show the usage.                                                                                                                                                            |
| `-v`, `--version`         | Show the version.                                                                                                                                                          |

Exit codes: `0` when no file failed (TODOs do not fail a run), `1` when a file failed to parse or
transform, `2` on a usage error or uncommitted changes.

The summary lists the files changed, unchanged, skipped (they load none of the packages) and
failed; every TODO by kind with `file:line`; the source packages still imported; the differences
that apply to every converted call; and the next steps.

## What is converted

| Package      | Status            |
| ------------ | ----------------- |
| `p-retry`    | converted (below) |
| `p-limit`    | converted (below) |
| `p-throttle` | converted (below) |
| `p-debounce` | converted (below) |

### `p-retry`

`p-retry`'s defaults differ from `retry`'s (10 retries from 1 s doubling without a cap or jitter,
against 3 from 200 ms with full jitter), so the codemod writes them out: the migrated call waits
exactly as before, and you can drop the values you do not need.

| `p-retry`                                                                                                                  | promisepilot                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `pRetry(input, options)`                                                                                                   | `retry(input, options)` (`pRetry<T>` keeps its type argument)                                         |
| `makeRetriable(fn, options)`                                                                                               | `retryable(fn, options)`; a method reference or a `function` that reads `this` + TODO `retry-this`    |
| an inline `input` with no parameter                                                                                        | unchanged                                                                                             |
| an inline `input` with one parameter `n`                                                                                   | `({ attempt: n })` (both 1-based)                                                                     |
| any other `input` `f` (a reference, a default or destructured parameter, a function using `arguments`)                     | `({ attempt }) => f(attempt)`; an expression other than a name or property chain + TODO `retry-input` |
| `retries`, `factor`, `signal`                                                                                              | same name                                                                                             |
| `minTimeout`, `maxTimeout`                                                                                                 | `minDelay`, `maxDelay`                                                                                |
| no `retries`, `minTimeout`, `maxTimeout`, `randomize`                                                                      | `retries: 10`, `minDelay: 1000`, `maxDelay: Infinity`, `jitter: 'none'`                               |
| `randomize: false`                                                                                                         | `jitter: 'none'`                                                                                      |
| `randomize: true` or an expression                                                                                         | `jitter: 'full'` (or `x ? 'full' : 'none'`) + TODO `retry-randomize`                                  |
| `maxRetryTime: Infinity`                                                                                                   | dropped (the default)                                                                                 |
| `maxRetryTime: ms`                                                                                                         | `totalTimeout: ms` + TODO `retry-max-retry-time`                                                      |
| `shouldRetry: ({ error, attemptNumber, retriesLeft }) => …` (only those keys, any local names)                             | `shouldRetry: (error, { attempt: attemptNumber, retriesLeft }) => …`                                  |
| any other `shouldRetry`                                                                                                    | kept + TODO `retry-should-retry`                                                                      |
| `onFailedAttempt`, `shouldConsumeRetry`, `unref`                                                                           | kept + TODO `retry-on-failed-attempt`, `retry-should-consume-retry`, `retry-unref`                    |
| options in a variable, with a spread or an unknown key                                                                     | passed through + TODO `retry-options`                                                                 |
| `new AbortError('message')` (a string or template literal)                                                                 | `new StopRetry('message')` + TODO `retry-stop`                                                        |
| `new AbortError(x)`, any other `x`                                                                                         | `new StopRetry(undefined, { cause: x })` + TODO `retry-stop`                                          |
| `x instanceof AbortError`                                                                                                  | `x instanceof StopRetry`                                                                              |
| any other use (`AbortError` extended or passed around, `pRetry` exported, spread or missing arguments, `makeRetriable<T>`) | kept + TODO `retry-other` (for `AbortError`, on every use: it converts completely or not at all)      |

`maxDelay: Infinity` is what `p-retry` used: `retry` accepts it and waits the same 1 s, 2 s, …,
512 s for the default 10 retries (checked by a test against the real `p-retry`). `p-retry` caps every
delay at `setTimeout`'s limit (2 147 483 647 ms, about 24.8 days) and `retry` does not, so when the
options are literals whose longest delay could pass that limit (`retries: 30`, say) or are not all
literals, the codemod writes `maxDelay: 2147483647` instead, which gives the same delays.

`p-retry`'s `AbortError` and promisepilot's own `AbortError` (a cancellation) are unrelated; the
codemod never imports promisepilot's, so the names do not collide.

Differences that apply to every converted call, printed once in the summary: `retry` also retries
`TypeError`s that are not network errors (`p-retry` rejected with them at once), honours a
`Retry-After` on the error, and rejects with `RetryError` (the last error as its `cause`, every
attempt in `attempts`) when retries run out, where `p-retry` rejected with the last error itself.

### `p-limit`

A limiter is converted completely or not at all: a `p-limit` limiter is a function and a
promisepilot `Limiter` is an object, so converting only some uses would break the others. When one
use of a limiter variable cannot be rewritten, the whole limiter stays as it was with the TODO
`limit-kept` on its creation.

| `p-limit`                                                                                                     | promisepilot                                                                                               |
| ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `const limit = pLimit(n)` / `pLimit({ concurrency: n })` (`const` or `let`)                                   | `const limit = createLimiter({ concurrency: n })`                                                          |
| `rejectOnClear` (a literal or a variable)                                                                     | dropped (`clear()` always rejects); TODO `limit-clear` on `clearQueue()` unless it was `true`              |
| `limit(fn)`, `fn` an inline function without parameters (a `function` that reads no `arguments`)              | `limit.run(fn)`                                                                                            |
| `limit(fn, ...args)` or any other `fn`                                                                        | `limit.run(() => fn(...args))`; TODO `limit-deferred` when `fn` or an argument may change before it starts |
| `limit.activeCount` / `limit.pendingCount`                                                                    | `limit.pending` / `limit.size`                                                                             |
| `limit.concurrency` (read)                                                                                    | unchanged                                                                                                  |
| `limit.concurrency = n` (as a statement)                                                                      | `limit.setConcurrency(n)`                                                                                  |
| `limit.clearQueue()`                                                                                          | `limit.clear()`                                                                                            |
| `limit.map(items, mapper)`, `mapper` an identifier, a member chain or an inline function                      | `Promise.all(Array.from(items, (item, index) => limit.run(() => mapper(item, index))))`                    |
| `limitFunction(fn, { concurrency })`                                                                          | `createLimiter({ concurrency }).wrap(fn)`; TODO `limit-function-clear` on `.clearQueue` uses of the result |
| `pLimit(n)(fn, ...args)`                                                                                      | `createLimiter({ concurrency: n }).run(…)` as above                                                        |
| a limiter reassigned, passed, returned, exported, typed, spread, written any other way, or another `map` call | kept + TODO `limit-kept` on its creation                                                                   |
| anything else (`pLimit` passed around, an options object with other keys, a class field, …)                   | kept + TODO `limit-other`                                                                                  |

`limit.map`'s rewrite is p-limit's own `map`: it shares the limit with every other task of the
limiter. The parameter names avoid every name `mapper` uses (`item2`, `index2`), and a mapper with
fixed parameters (inline, or a local `function` or `const`) gets only as many arguments as it
declares, so TypeScript accepts the call. A limiter whose name is declared twice in one function
(two blocks with `const limit`) is kept: scope analysis cannot tell the two apart. A call with
`await` or `yield` in its arguments keeps its limiter too (the arguments cannot move into an
arrow).

Differences that apply to every converted limiter, printed once in the summary: `clear()` always
rejects the queued calls (with `QueueClearedError`; `p-limit`'s `rejectOnClear: true` rejected with
an `AbortError`); a synchronous `fn` still works at run time but TypeScript asks for a function
that returns a promise. `limit.run(() => fn(...args))` and a member-chain mapper call `fn` as a
method of its object (`api.get(path)`), where `p-limit` called it without `this`.

### `p-throttle`

A throttle shares one budget across every function it wraps; so does one limiter shared through
`.wrap`. A throttle is converted with all of its uses or not at all.

| `p-throttle`                                                                                                           | promisepilot                                                    |
| ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `const throttle = pThrottle({ limit, interval })`                                                                      | `const throttle = createLimiter({ rate: { limit, interval } })` |
| `throttle(fn)`                                                                                                         | `throttle.wrap(fn)`                                             |
| inline `pThrottle({ limit, interval })(fn)`                                                                            | `createLimiter({ rate: { limit, interval } }).wrap(fn)`         |
| `{ strict: true }` or `{ strict: false }`                                                                              | dropped (the window always slides)                              |
| `{ signal }`, `{ onDelay }`, `{ weight }`                                                                              | kept + TODO `throttle-no-equivalent`                            |
| options not an object literal (a variable, a spread, a computed key, a getter), or `limit`/`interval` missing          | kept + TODO `throttle-options`                                  |
| a literal `limit` that is not an integer ≥ 1 or a literal `interval` that is not > 0 (`limit: 0`, `interval: 0`)       | kept + TODO `throttle-range`                                    |
| the throttle used other than as `throttle(fn)` (exported, passed around, bound with `let`, called with more arguments) | kept + TODO `throttle-escapes`                                  |
| `.isEnabled`, `.queueSize`, `.abort` on a throttled function bound with `const`                                        | TODO `throttle-property` at the use                             |
| an inline `function` that reads `this`                                                                                 | converted + TODO `throttle-this`                                |
| anything else (`pThrottle` passed around or exported, a named import)                                                  | kept + TODO `throttle-other`                                    |

Differences that apply to every converted throttle, printed once in the summary: the window
slides, at most `limit` starts in any `interval`. Non-strict `p-throttle` used fixed windows, which
let up to twice `limit` calls start around a window boundary; strict `p-throttle` also spaced queued
calls `interval / limit` apart once the window was full, so in a burst longer than `limit + 1` calls
the later ones may now start sooner (never more than `limit` per `interval`). The wrapped function
is called without the caller's `this`. A `limit` or `interval` that is not a literal cannot be
checked: `createLimiter` throws a `RangeError` for a `limit` that is not an integer ≥ 1 or an
`interval` that is not > 0. A synchronous `fn` still works, but TypeScript asks for one that returns
a promise.

### `p-debounce`

| `p-debounce`                                                                                                                              | promisepilot                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `pDebounce(fn, wait)`, `fn` an inline function with fixed parameters                                                                      | `debounceAsync(fn, wait)`                             |
| `pDebounce(fn, wait)`, any other `fn` (a reference, a default, optional or rest parameter, a `function` that reads `this` or `arguments`) | `debounceAsync(fn, wait)` + TODO `debounce-fn-signal` |
| `{ before: true }`                                                                                                                        | `{ leading: true, trailing: false }`                  |
| `{ before: false }` or no options                                                                                                         | no options                                            |
| `{ signal }`                                                                                                                              | dropped + TODO `debounce-signal`                      |
| `pDebounce.promise(fn)` or `{ after: false }`                                                                                             | `dedupe(fn, { key: () => '' })`                       |
| `pDebounce.promise(fn, { after: true })`                                                                                                  | kept + TODO `debounce-after`                          |
| anything else (other options, an options variable, spread or missing arguments, type arguments, `pDebounce` passed around or exported)    | kept + TODO `debounce-other`                          |

Differences that apply to every converted call, printed once in the summary: a newer invocation
aborts the one still running (its `AbortSignal` fires) and its callers get the newer result, where
`p-debounce` let both run; with `before: true`, calls in a burst whose leading call failed reject
with its error, where `p-debounce` resolved them with `undefined`.

### Imports

- Recognised: `import pDebounce from 'p-debounce'` (any local name, or `{ default as x }`),
  named and aliased imports (`import pRetry, { makeRetriable, AbortError as Stop } from 'p-retry'`,
  `import { limitFunction } from 'p-limit'`), `const x = require('p-retry')`,
  `const x = require('p-retry').default` and destructured `require`
  (`const { default: x, AbortError } = require('p-retry')`) at the top level of the file.
- New names come from `'promisepilot'` in the file's module system (`import` or `require`), merged
  into an existing promisepilot import. A name already used in the file is imported under an alias
  (`retry as pilotRetry`).
- Only references that resolve to the import are rewritten: a local variable or parameter named
  like it is left alone.
- The source import is removed once nothing uses it; otherwise it stays next to the new one.

## TODO comments

A TODO is one line comment above the statement it concerns. Running the codemod again adds no
second copy. Fix the code, then delete the comment.

| Kind                         | Message                                                                                                                                    | Manual fix                                                                                                                                                                                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `retry-input`                | the input expression is now evaluated on every attempt: move it into a variable if that matters                                            | `p-retry` evaluated `pRetry(makeFn(), …)`'s `makeFn()` once; the rewrite calls it per attempt. If that matters, `const fn = makeFn()` before the call and pass `({ attempt }) => fn(attempt)`.                                                                                                  |
| `retry-this`                 | retryable calls fn without `this`: bind the method if it reads `this`                                                                      | `makeRetriable` passed the wrapper's `this` on. If `fn` uses `this`, pass `client.get.bind(client)` or `(...args) => client.get(...args)`.                                                                                                                                                      |
| `retry-randomize`            | jitter: 'full' waits a random 0-100 % of the delay (p-retry's randomize waited 100-200 %): check the delays                                | Keep `'full'` (shorter waits, as most retry advice suggests), or use `jitter: 'equal'` (50–100 %) with a doubled `minDelay` to stay close to the old 100–200 %.                                                                                                                                 |
| `retry-max-retry-time`       | maxRetryTime is now totalTimeout: it also aborts the running attempt and rejects with TimeoutError                                         | `p-retry` let the running attempt finish and stopped retrying; `totalTimeout` aborts the attempt's signal and rejects with `TimeoutError`. Catch that, or drop the option.                                                                                                                      |
| `retry-should-retry`         | shouldRetry now gets (error, { attempt, retriesLeft, elapsed }): rewrite it for these arguments                                            | `shouldRetry: (error, { attempt, retriesLeft }) => …`. Before `p-retry` 7 the callback got the error with `attemptNumber` and `retriesLeft` on it; `retryDelay`/`retriesConsumed` have no equivalent.                                                                                           |
| `retry-on-failed-attempt`    | onFailedAttempt has no exact equivalent: move it to onRetry (not called after the last attempt)                                            | `onRetry: (error, { attempt, retriesLeft, delay }) => …` runs before each pause; for the last failure, catch the rejection (`RetryError`). Unlike `onFailedAttempt` it is not awaited.                                                                                                          |
| `retry-should-consume-retry` | shouldConsumeRetry has no promisepilot equivalent: every failed attempt now uses a retry                                                   | Raise `retries`, or decide in `shouldRetry` and loop around `retry` yourself for failures that should not count.                                                                                                                                                                                |
| `retry-unref`                | unref has no promisepilot equivalent: a pending retry keeps the process alive                                                              | Drop it, or abort a `signal` on shutdown so the pending pause ends.                                                                                                                                                                                                                             |
| `retry-options`              | options passed through as is: rename minTimeout/maxTimeout/randomize/maxRetryTime and write out p-retry's defaults                         | Write the options as an object literal and run the codemod again, or rename them by hand and add `retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none'` where unset.                                                                                                                 |
| `retry-stop`                 | retry rejects with this StopRetry (p-retry rejected with the error it wrapped): check what catches it                                      | Catch `StopRetry` (its `message` or `cause` holds what `AbortError` wrapped), or unwrap it: `catch (e) { throw e instanceof StopRetry && e.cause ? e.cause : e }`.                                                                                                                              |
| `retry-other`                | this use of p-retry is not converted: rewrite it with retry or retryable by hand                                                           | Call `pRetry`/`makeRetriable` directly with literal arguments and run the codemod again, or convert by hand; replace `class X extends AbortError` with `extends StopRetry`.                                                                                                                     |
| `limit-kept`                 | this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand | Find the use the codemod could not map (see the `p-limit` table). Where the limiter only travels, pass the promisepilot limiter and change the callee to `limiter.run(() => fn(...args))`; then convert every use by hand.                                                                      |
| `limit-clear`                | clear() rejects the queued calls with QueueClearedError (clearQueue() left them pending): handle that rejection where they are awaited     | The queued calls' promises now reject: catch `QueueClearedError` where they are awaited (`Promise.allSettled`, or `.catch((e) => { if (!(e instanceof QueueClearedError)) throw e })`).                                                                                                         |
| `limit-deferred`             | fn and its arguments are now read when the task starts, not when it is queued: check they do not change in between                         | A queued task now reads `fn` and its arguments when it starts. If one can change in between (a loop counter declared with `var`, a mutated object), copy it into a `const` first: `const path = paths[i]; limit.run(() => fetch(path))`.                                                        |
| `limit-function-clear`       | the wrapped function has no clearQueue(): keep the createLimiter in a variable and call its clear()                                        | `const limiter = createLimiter({ concurrency })`, `const limited = limiter.wrap(fn)`, and call `limiter.clear()`.                                                                                                                                                                               |
| `limit-other`                | this use of p-limit is not converted: rewrite it with createLimiter by hand                                                                | Write the limiter as `const limit = pLimit(n)` with a plain call and run the codemod again, or convert it by hand.                                                                                                                                                                              |
| `throttle-options`           | p-throttle options other than a literal { limit, interval, strict } are not converted: this throttle is kept                               | Write the options as a literal, `pThrottle({ limit: 2, interval: 1000 })`, and run the codemod again, or use `createLimiter({ rate: { limit, interval } })` and `.wrap` by hand.                                                                                                                |
| `throttle-no-equivalent`     | signal, onDelay and weight have no promisepilot equivalent: this throttle is kept                                                          | Keep `p-throttle` for this throttle, or drop the option: for `signal`, pass a signal per call with `limiter.run((signal) => fn(…), { signal })`, or call `limiter.clear()` when it aborts; for `onDelay`, compare `limiter.size` before the call.                                               |
| `throttle-range`             | createLimiter needs an integer limit ≥ 1 and an interval > 0: this throttle is kept                                                        | `interval: 0` throttles nothing: call the function directly. Otherwise pick an integer `limit` ≥ 1 and run the codemod again.                                                                                                                                                                   |
| `throttle-escapes`           | this throttle is used other than as throttle(fn): it is kept; convert it and its uses by hand                                              | Make the throttle a `const` used only as `throttle(fn)` and run the codemod again, or convert it by hand: `createLimiter({ rate })`, every `throttle(fn)` → `limiter.wrap(fn)`, including in the modules it is passed to.                                                                       |
| `throttle-property`          | isEnabled, queueSize and abort do not exist on a wrapped function: use the limiter's size, pause() or clear()                              | `queueSize` → `limiter.size`; `isEnabled = false` → `limiter.pause()` (queued calls wait instead of running unthrottled), `true` → `limiter.resume()`; `abort()` → `limiter.clear()` (queued calls reject with `QueueClearedError`).                                                            |
| `throttle-this`              | the wrapped function no longer gets the caller's `this`: bind it to its object or rewrite it as an arrow function                          | `.wrap` calls `fn(...args)`. Refer to the object by name (`counter.count`), or wrap a bound function, `limiter.wrap(fn.bind(counter))`.                                                                                                                                                         |
| `throttle-other`             | this use of p-throttle is not converted: rewrite it with createLimiter({ rate }) by hand                                                   | Import the default export (`import pThrottle from 'p-throttle'`) and call it directly, then run the codemod again, or use `createLimiter({ rate: { limit, interval } })` by hand.                                                                                                               |
| `debounce-fn-signal`         | fn now gets an AbortSignal as an extra last argument: check it has no optional or rest parameter                                           | `debounceAsync` calls `fn(...args, signal)`. If `fn` has an optional, default or rest parameter (or reads `arguments`), the signal lands in it: wrap it, `debounceAsync((q) => search(q), 300)`, or use the signal.                                                                             |
| `debounce-signal`            | the signal option was dropped: call the debounced function's cancel() when it aborts                                                       | `signal.addEventListener('abort', () => debounced.cancel(), { once: true })`.                                                                                                                                                                                                                   |
| `debounce-after`             | pDebounce.promise with `after: true` has no promisepilot equivalent: kept as is                                                            | Keep `p-debounce` for this call, or queue the latest arguments yourself while a call runs.                                                                                                                                                                                                      |
| `debounce-other`             | this use of p-debounce is not converted: rewrite it with debounceAsync by hand                                                             | Write the call with literal options (`{ before: true }` → `{ leading: true, trailing: false }`) and run the codemod again, or convert it by hand.                                                                                                                                               |
| `namespace-import`           | `import * as` is not converted: import the default export by name and run the codemod again                                                | `import pDebounce from 'p-debounce'` (or `pLimit from 'p-limit'`, `pThrottle from 'p-throttle'`), then run the codemod again.                                                                                                                                                                   |
| `re-export`                  | re-exports are not converted: re-export the promisepilot equivalent by hand                                                                | `export { debounceAsync } from 'promisepilot'` or `createLimiter` (the API differs, so check the importers).                                                                                                                                                                                    |
| `dynamic-import`             | dynamic import() is not converted: convert the code that uses it by hand                                                                   | `const { debounceAsync } = await import('promisepilot')` and convert the calls.                                                                                                                                                                                                                 |
| `require`                    | this require() is not converted: use a top-level `const x = require(…)` or destructure it                                                  | Move the `require` to a top-level `const`, then run the codemod again.                                                                                                                                                                                                                          |
| `type-only`                  | a type from the source package is kept: use promisepilot's types instead                                                                   | `p-debounce`'s `Options` → `DebounceOptions`; `ReturnType<typeof pDebounce>` → `DebouncedFn<Args, Result>`; `p-retry`'s `Options` → `RetryOptions`; `p-limit`'s `LimitFunction` → `Limiter`; `p-throttle`'s `Options` → `LimiterOptions`, `ThrottledFunction<F>` → `F`. Then remove the import. |

## Limits

- **Node only**, 20 or newer.
- **No `package.json` edits**: install `promisepilot` and remove the packages the summary says are
  no longer imported with your package manager.
- **Run your formatter**: the codemod reprints only what it changes (recast), in the file's quote
  style and without semicolons when the file has none, but new objects may be laid out differently.
- Version-dependent forms are rewritten only when their syntax proves the version; the codemod
  does not read lockfiles.

## With the jscodeshift CLI

The transform is exported as CommonJS for existing jscodeshift pipelines:

```sh
npx jscodeshift -t node_modules/@promisepilot/migrate/dist/transform.cjs src
```

It picks the parser per file itself (`--promisepilotParser=ts` forces one), reads `--only`, reports
each TODO through jscodeshift's report and counts them in its stats (shown in `--dry` runs).

## License

MIT
