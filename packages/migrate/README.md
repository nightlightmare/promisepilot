# @promisepilot/migrate

[![npm](https://img.shields.io/npm/v/@promisepilot/migrate)](https://www.npmjs.com/package/@promisepilot/migrate)
[![license](https://img.shields.io/npm/l/@promisepilot/migrate)](https://github.com/nightlightmare/promisepilot/blob/main/LICENSE)

A codemod that moves code from `p-limit` and `p-debounce` to
[promisepilot](https://github.com/nightlightmare/promisepilot#readme), with `p-retry` and
`p-throttle` to follow. It rewrites a construct only when the result behaves the same; everything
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

| Package      | Status                                    |
| ------------ | ----------------------------------------- |
| `p-limit`    | converted (below)                         |
| `p-debounce` | converted (below)                         |
| `p-retry`    | not yet: files are left untouched for now |
| `p-throttle` | not yet: files are left untouched for now |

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

- Recognised: `import pDebounce from 'p-debounce'` (any local name, or `{ default as x }`), named
  imports such as `import { limitFunction } from 'p-limit'`, `const x = require('p-debounce')`,
  `const x = require('p-debounce').default` and destructured `require`
  (`const { default: x, limitFunction } = require('p-limit')`) at the top level of the file.
- New names come from `'promisepilot'` in the file's module system (`import` or `require`), merged
  into an existing promisepilot import. A name already used in the file is imported under an alias
  (`debounceAsync as pilotDebounceAsync`).
- Only references that resolve to the import are rewritten: a local variable or parameter named
  like it is left alone.
- The source import is removed once nothing uses it; otherwise it stays next to the new one.

## TODO comments

A TODO is one line comment above the statement it concerns. Running the codemod again adds no
second copy. Fix the code, then delete the comment.

| Kind                   | Message                                                                                                                                    | Manual fix                                                                                                                                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `limit-kept`           | this limiter is kept: one of its uses cannot be converted (passed, returned, exported, reassigned, …); convert it to createLimiter by hand | Find the use the codemod could not map (see the `p-limit` table). Where the limiter only travels, pass the promisepilot limiter and change the callee to `limiter.run(() => fn(...args))`; then convert every use by hand.               |
| `limit-clear`          | clear() rejects the queued calls with QueueClearedError (clearQueue() left them pending): handle that rejection where they are awaited     | The queued calls' promises now reject: catch `QueueClearedError` where they are awaited (`Promise.allSettled`, or `.catch((e) => { if (!(e instanceof QueueClearedError)) throw e })`).                                                  |
| `limit-deferred`       | fn and its arguments are now read when the task starts, not when it is queued: check they do not change in between                         | A queued task now reads `fn` and its arguments when it starts. If one can change in between (a loop counter declared with `var`, a mutated object), copy it into a `const` first: `const path = paths[i]; limit.run(() => fetch(path))`. |
| `limit-function-clear` | the wrapped function has no clearQueue(): keep the createLimiter in a variable and call its clear()                                        | `const limiter = createLimiter({ concurrency })`, `const limited = limiter.wrap(fn)`, and call `limiter.clear()`.                                                                                                                        |
| `limit-other`          | this use of p-limit is not converted: rewrite it with createLimiter by hand                                                                | Write the limiter as `const limit = pLimit(n)` with a plain call and run the codemod again, or convert it by hand.                                                                                                                       |
| `debounce-fn-signal`   | fn now gets an AbortSignal as an extra last argument: check it has no optional or rest parameter                                           | `debounceAsync` calls `fn(...args, signal)`. If `fn` has an optional, default or rest parameter (or reads `arguments`), the signal lands in it: wrap it, `debounceAsync((q) => search(q), 300)`, or use the signal.                      |
| `debounce-signal`      | the signal option was dropped: call the debounced function's cancel() when it aborts                                                       | `signal.addEventListener('abort', () => debounced.cancel(), { once: true })`.                                                                                                                                                            |
| `debounce-after`       | pDebounce.promise with `after: true` has no promisepilot equivalent: kept as is                                                            | Keep `p-debounce` for this call, or queue the latest arguments yourself while a call runs.                                                                                                                                               |
| `debounce-other`       | this use of p-debounce is not converted: rewrite it with debounceAsync by hand                                                             | Write the call with literal options (`{ before: true }` → `{ leading: true, trailing: false }`) and run the codemod again, or convert it by hand.                                                                                        |
| `namespace-import`     | `import * as` is not converted: import the default export by name and run the codemod again                                                | `import pDebounce from 'p-debounce'`, then run the codemod again.                                                                                                                                                                        |
| `re-export`            | re-exports are not converted: re-export the promisepilot equivalent by hand                                                                | `export { debounceAsync } from 'promisepilot'` (the API differs, so check the importers).                                                                                                                                                |
| `dynamic-import`       | dynamic import() is not converted: convert the code that uses it by hand                                                                   | `const { debounceAsync } = await import('promisepilot')` and convert the calls.                                                                                                                                                          |
| `require`              | this require() is not converted: use a top-level `const x = require(…)` or destructure it                                                  | Move the `require` to a top-level `const`, then run the codemod again.                                                                                                                                                                   |
| `type-only`            | a type from the source package is kept: use promisepilot's types instead                                                                   | `Options` → `DebounceOptions`; `ReturnType<typeof pDebounce>` → `DebouncedFn<Args, Result>`; p-limit's `LimitFunction` → `Limiter`. Then remove the import.                                                                              |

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
