# 41. @promisepilot/migrate: exact rewrites or a TODO, on jscodeshift's runner

- Status: accepted
- Date: 2026-12-15
- Amends: spec §8 (the "no runtime `dependencies`" rule for scoped packages)
- Design: `docs/design/stage-4.md` Q38–Q61

## Context

Spec §10 asks for a codemod on jscodeshift, `npx @promisepilot/migrate` (bin
`promisepilot-migrate`, `packages/migrate`), that moves `p-retry`, `p-limit`, `p-throttle` and
`p-debounce` code to promisepilot. The libraries differ from promisepilot in defaults
(`p-retry`: 10 retries from 1 s without jitter; promisepilot: 3 from 200 ms with full jitter), in
callback shapes (which also changed between `p-retry` majors), in signal handling
(`debounceAsync` passes an `AbortSignal` as an extra last argument) and in object shapes (a
`p-limit` limiter is a function, a promisepilot limiter is an object). Spec §8 says scoped
packages have no runtime dependencies.

## Decision

- **Exact or TODO.** A construct is rewritten only when the result behaves the same; otherwise
  it is left as it was with a one-line `// TODO(promisepilot-migrate): …` comment from a fixed,
  documented table. A binding (a `pLimit()` limiter, a `pThrottle()` throttle) is converted
  completely or not at all. Defaults that differ are written out explicitly
  (`retry(fn, { retries: 10, minDelay: 1000, maxDelay: Infinity, jitter: 'none' })`), so the
  migrated program behaves as before; differences that apply to every call (`RetryError`, the
  `TypeError` rule, the sliding window, a newer debounced invocation aborting the older one) are
  printed once in the summary, not as a TODO at every call. Version-dependent forms are rewritten
  only when their syntax proves the version. Running the codemod twice changes nothing more.
- **jscodeshift is a runtime dependency** (`^17.4.1`, the only one). The "no runtime
  dependencies" rule applies to libraries an app imports; the codemod is a command run once and
  never bundled. Bundling is impossible (the runner forks workers that `require` the transform by
  path) and a peer dependency would break `npx`.
- **The CLI calls jscodeshift's documented JS API** `require('jscodeshift/src/Runner').run(…)`
  with the built CommonJS transform, `babel: false`, and its own flags parsed with
  `node:util` `parseArgs`. The transform picks the parser per file by extension (`ts`, `tsx`,
  `babel`) unless one is forced. The CLI refuses to write on a dirty git tree without `--force`,
  never edits `package.json`, and exits `1` only when a file fails (TODOs do not fail a run).
- **Imports** go to the root `'promisepilot'`, in the file's own module system, merged with an
  existing import and aliased on a name clash; references are found through scope analysis.
- **Package**: Node ≥ 20 only; exports the bin and `./transform`; no size budget; released by
  `scripts/release.mjs` like every scoped package, starting at `0.0.0` with a minor changeset;
  the maintainer publishes `0.0.0` by hand and adds the trusted publisher.

## Consequences

Users get either code that behaves as before or a TODO pointing at the difference, never a
silent behaviour change; the cost is noisier output (explicit old defaults) and more TODOs on
unusual code. `npx @promisepilot/migrate` downloads jscodeshift and Babel (tens of MB) once. A
jscodeshift major that moves `src/Runner` needs a CLI change; the dependency range is pinned to
one major.

## Amendment: implementation details (issue #54, 2026-12-15)

Found while building the package and the `p-debounce` pass; each keeps the decision's intent.

- **Summary data.** jscodeshift 17's worker forwards `api.stats` only in `--dry` runs and prints
  `api.report` lines itself, so neither reaches the CLI in a writing run. The transform still
  reports every TODO through `api.report` and counts it through `api.stats` (for the raw
  jscodeshift CLI), and in addition appends one JSON line per processed file (TODOs with their
  output line, libraries converted, source packages still loaded) to a file the CLI passes as the
  `promisepilotLog` option. The summary lists every TODO present in the processed files (also
  ones kept from an earlier run), in message-table order with sorted places.
- **`--print` implies `--dry`.** jscodeshift's `--print` alone also writes files, which would
  bypass the git guard (design Q54 exempts `--print`).
- **`.gitignore`.** The runner throws when `gitignore: true` and the working directory has no
  `.gitignore`; the CLI passes it only when the file exists.
- **Output layout** (extends design Q56). New code is parsed from text with the file's parser and
  inserted (recast then prints it as written), so `{ leading: true, trailing: false }`, `{ key: ()
  => '' }` and a destructured `require` stay on one line; a file in which no line ends with `;`
  gets no semicolons from the reprint.
- **Source forms.** `const x = require('p-debounce').default` is recognised like `const x =
  require('p-debounce')`. A `function` expression that reads `this` or `arguments` (or declares a
  `this` parameter) is not an "inline function with fixed parameters": it is converted with the
  `debounce-fn-signal` TODO.
- **Removal advice.** The summary suggests removing a package from `package.json` only after a run
  in which no file failed (a failed file may still import it).
- **Transform module.** `dist/transform.cjs` sets `exports.default` (not `module.exports`), so its
  `export default` types are correct under `attw`; jscodeshift unwraps `.default`.
- **Release dry run.** `scripts/release.mjs --dry-run` now also prints a "skipped" line for each
  package still at `0.0.0`.

## Amendment: the `p-retry` pass (issue #55, 2026-12-18)

Found while building the `p-retry` pass; each keeps the "exact or TODO" intent of design Q46.

- **`randomize: true` gets a TODO.** Q46 maps it to `jitter: 'full'` as if exact, but p-retry's
  `randomize` waits 100–200 % of the delay and `'full'` waits 0–100 %. The rewrite is kept and
  `retry-randomize` says so; a non-literal `randomize: x` becomes `jitter: x ? 'full' : 'none'`
  with the same TODO.
- **`maxDelay: Infinity` or `2147483647`.** `retry` accepts `maxDelay: Infinity`, and its delays
  for the default 10 retries are p-retry's (a behaviour test runs both on fake timers for k = 0, 3
  and 11 failures). p-retry caps every delay at `setTimeout`'s limit (2³¹ − 1 ms) and `retry` does
  not (a longer timer fires at once), so `Infinity` (written or default) and a literal above the
  cap become `2147483647` unless `retries`, `minTimeout`, `factor` and `randomize` are literals
  whose longest delay stays below it.
- **`maxRetryTime: Infinity`** is p-retry's default and is dropped, not mapped to `totalTimeout`.
- **A non-inline `input` that is not a name or property chain** (`pRetry(makeFn(), …)`) gets the
  `retry-input` TODO: `({ attempt }) => f(attempt)` evaluates `f` on every attempt, where p-retry
  evaluated it once. A name or a property chain is rewritten without one; an inline function with
  a default, destructured or second parameter, or one that reads `arguments`, is wrapped the
  same way (p-retry passed exactly one argument, so this is exact).
- **`makeRetriable` and `this`.** `makeRetriable` passed the wrapper's `this` on; `retryable` does
  not. A method reference (`makeRetriable(client.get)`) or a `function` that reads `this` gets the
  `retry-this` TODO; `makeRetriable<T>(…)` (its type argument does not fit `retryable`'s) stays
  with `retry-other`.
- **`shouldRetry`** is also rewritten as a method (`shouldRetry({ error }) {…}`) and with renamed
  locals; without `error` in the pattern the first parameter is a fresh `_error`. A `function`
  that reads `this` or `arguments` keeps the TODO (p-retry called it on the options object with
  one argument).
- **`AbortError` converts completely or not at all**, like a limiter: when one use is not a
  `new AbortError(x)` with at most one argument or the right side of `instanceof` (a subclass,
  say), every use keeps p-retry's class with the `retry-other` TODO, because a `throw new
  AbortError()` left as it is would now be retried.
- **Layout.** A multi-line options object is reprinted one property per line with the file's
  indentation (relative to the line it starts on) and its trailing comma; any other stays on one
  line. The transform prints with `wrapColumn: Infinity` so recast never breaks a long rewritten
  line on its own.

## Amendment: the `p-limit` pass (issue #56, 2026-12-18)

Found while building the `p-limit` pass (design Q47); each keeps the decision's intent.

- **Deferred evaluation.** `p-limit` reads `fn` and its arguments when `limit(fn, ...args)` is
  called; `limit.run(() => fn(...args))` reads them when the task starts. The rewrite is exact
  when they cannot change in between: literals, `this`, inline functions, and variables declared
  once and never written. Anything else (a member such as `api.get`, an element `paths[i]`, a
  `var` loop counter, a call) is still converted, with a `limit-deferred` TODO, as `p-debounce`'s
  `debounce-fn-signal` is: keeping the whole limiter for a difference that rarely matters would
  leave most real code unconverted. The same applies to a member-chain `limit.map` mapper.
- **`await`/`yield` in arguments.** `limit(fn, await x)` cannot move into an arrow; the limiter is
  kept with `limit-kept` (an inline `pLimit(n)(…)` gets `limit-other`).
- **Mapper arity.** `limit.map(items, mapper)` passes `mapper` only as many of `(item, index)` as
  it declares when it is a function with fixed parameters (inline, or a local `function` or
  `const` never reassigned): the extra argument cannot reach it, and TypeScript rejects the call
  otherwise. Any other mapper gets both.
- **`rejectOnClear`** is dropped only when it is a literal or a variable (dropping an expression
  could drop a side effect); otherwise the creation gets `limit-other`. The options object is
  re-parsed so it stays on one line.
- **`limitFunction`** is converted only with an options object literal (a variable would become
  `{ concurrency: options }`) and not when its result is destructured (`const { clearQueue } =
  …`); both get `limit-other`. An inline `pLimit(x)` with a variable `x` is converted as the
  concurrency: an options object in `x` makes `createLimiter` throw a `RangeError` at once.
- **Kept limiters.** A limiter declared with a type annotation or `export`ed, or whose name is
  declared twice in one function (ast-types has no block scopes, so two `const limit` in sibling
  blocks cannot be told apart), is kept with `limit-kept`.
- **Summary note.** Besides `clear()` always rejecting (with `QueueClearedError`, where
  `rejectOnClear: true` rejected with an `AbortError`), the note says `fn` is called as a method
  of its object (`api.get(path)`), where `p-limit` called it without `this`.

## Amendment: the `p-throttle` pass (issue #57, 2026-12-18)

Found while building the `p-throttle` pass (design Q48); each keeps the decision's intent.

- **`strict: true` is not quite the sliding window.** Q48 drops `strict` because promisepilot's
  window "is always sliding (= `strict: true`)". That holds for bursts of up to `limit + 1` calls
  (the behaviour test compares start times against the real `p-throttle` 8.1.1); in a longer
  burst strict `p-throttle` also starts each queued call at least `interval / limit` after the
  previous one, while the sliding window starts it as soon as fewer than `limit` calls started in
  the last `interval`. Options: (a) convert, and say so in the summary; (b) keep every strict
  throttle with a TODO; (c) emulate the spacing. **Adopted: (a).** The rewrite never starts a call
  later than `p-throttle` and never more than `limit` calls in any `interval` (a property test
  checks both), which is the guarantee a rate limit is used for; non-strict `p-throttle` (the
  default) already differs more (fixed windows allow up to `2 × limit` around a boundary) and
  Q48 converts it with a note; (b) would leave nearly every throttle unconverted; (c) has no
  promisepilot equivalent. The summary note states both window differences.
- **Values `createLimiter` rejects.** `p-throttle` accepts `limit: 0`, a fractional `limit` and
  `interval: 0`; `createLimiter` throws a `RangeError` for them. A throttle whose `limit` or
  `interval` is such a number literal is kept with a `throttle-range` TODO; values that are not
  literals cannot be checked and are covered by the summary note.
- **`this`.** `p-throttle` calls `fn` with the caller's `this`; `.wrap` does not. An inline
  `function` expression that reads its own `this` is converted with a `throttle-this` TODO (the
  rewrite is still valid code, and the fix is local); a reference cannot be checked and is
  covered by the summary note, as for every wrapped function a method call would reach.
- **Escaping throttles.** "The throttle binding used any other way" covers a throttle that is
  exported, passed as a value, bound with `let` or destructuring, or called with other than one
  plain argument; it is kept with a `throttle-escapes` TODO on its `pThrottle(…)` call.
  `.isEnabled`, `.queueSize` and `.abort` are found on a `const` throttled function, exported or
  not.
