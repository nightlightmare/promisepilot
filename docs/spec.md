# promisepilot

> Retry, rate limiting, concurrency, async debounce and timeouts with one coherent, AbortSignal-first API. Zero dependencies.

## 1. Name and uniqueness

- **npm:** `promisepilot` is available (checked 23.10.2026); `promise-pilot` and `promise_pilot` are available too, so there is no conflict under the similar-names rule.
- **PyPI:** `promisepilot` is available (see section 9 on whether a port is worth it).
- Meaning of the name: a "pilot for promises" that controls when, how many times and how many in parallel asynchronous operations run.

## 2. Publication descriptions

**npm `description`:**
`Retry with backoff, rate limiter, concurrency queue, async debounce/throttle, timeouts. AbortSignal-first, zero deps, TS.`

**GitHub About:**
`🧭 Fly your promises safely: retry, rate limit, concurrency, async debounce and timeouts — one API, built around AbortSignal.`

**Keywords:** `retry`, `backoff`, `exponential-backoff`, `rate-limit`, `throttle`, `debounce`, `concurrency`, `queue`, `p-limit`, `timeout`, `abort`, `abortsignal`, `promise`, `async`.

## 3. Full package description

### Problem

A typical project has `p-retry`, `p-limit`, `p-queue`, `p-throttle`, `lodash.debounce` and hand-written `sleep`/`withTimeout` living side by side. They follow different cancellation conventions. Some do not support `AbortSignal`, some leave `abort` listeners on the signal (a memory leak in long-lived applications). On top of that there is the classic race: `lodash.debounce` knows nothing about promises, so the response to an old search query overwrites the new one. Combining them is awkward: retries inside a limiter hold a slot while waiting for backoff.

### Solution

A set of primitives built on the same principles:

1. **Cancellation through `AbortSignal` everywhere.** Every function accepts a `signal`; any wait (backoff, queue, timeout) is interrupted immediately and listeners are removed.
2. **Composition.** Primitives wrap functions and return functions with the same signature, so they nest inside each other in any order.
3. **Predictable errors.** Typed classes `AbortError`, `TimeoutError`, `RetryError` (holds all attempts), `QueueClearedError`.
4. **Deterministic testing.** Time and randomness are injected (`clock`, `random`), so users can test their own code without mocking globals.

## 4. API

```ts
// ---------- Базовые ----------
function sleep(ms: number, opts?: { signal?: AbortSignal }): Promise<void>;

function withTimeout<T>(
  task: Promise<T> | ((signal: AbortSignal) => Promise<T>),
  ms: number,
  opts?: { signal?: AbortSignal; message?: string }
): Promise<T>;
// Если передана функция, она получает signal, который абортится по таймауту, и операция реально отменяется.

// ---------- Retry ----------
interface RetryOptions {
  retries?: number;                    // по умолчанию 3 (итого до 4 попыток)
  minDelay?: number;                   // мс, по умолчанию 200
  maxDelay?: number;                   // мс, по умолчанию 30_000
  factor?: number;                     // по умолчанию 2
  jitter?: 'full' | 'equal' | 'decorrelated' | 'none'; // по умолчанию 'full'
  attemptTimeout?: number;             // таймаут одной попытки
  totalTimeout?: number;               // общий бюджет времени
  shouldRetry?: (err: unknown, ctx: AttemptContext) => boolean | Promise<boolean>;
  retryAfter?: (err: unknown) => number | undefined; // мс; по умолчанию читает Retry-After из Response/ошибок fetch
  onRetry?: (err: unknown, ctx: AttemptContext & { delay: number }) => void;
  signal?: AbortSignal;
}
interface AttemptContext { attempt: number; retriesLeft: number; elapsed: number }

function retry<T>(fn: (ctx: AttemptContext & { signal: AbortSignal }) => Promise<T>, opts?: RetryOptions): Promise<T>;
function retryable<A extends unknown[], T>(fn: (...args: A) => Promise<T>, opts?: RetryOptions): (...args: A) => Promise<T>;

class RetryError extends Error { attempts: { error: unknown; at: number }[] }
class StopRetry extends Error {}  // бросить внутри fn, чтобы прекратить ретраи немедленно

// Готовые предикаты
const retryOn: {
  network(): (err: unknown) => boolean;                 // TypeError fetch, ECONNRESET, ETIMEDOUT…
  status(...codes: number[]): (err: unknown) => boolean; // по умолчанию 408, 425, 429, 500, 502, 503, 504
  any(...preds: Array<(e: unknown) => boolean>): (err: unknown) => boolean;
};

// ---------- Limiter ----------
interface LimiterOptions {
  concurrency?: number;                         // по умолчанию Infinity
  rate?: { limit: number; interval: number };   // например, 10 запросов за 1000 мс, скользящее окно
  autoStart?: boolean;                          // по умолчанию true
  clock?: Clock;
}
interface Limiter {
  run<T>(fn: (signal: AbortSignal) => Promise<T>, opts?: { priority?: number; signal?: AbortSignal; key?: string }): Promise<T>;
  wrap<A extends unknown[], T>(fn: (...args: A) => Promise<T>, opts?: { priority?: number }): (...args: A) => Promise<T>;
  pause(): void;
  resume(): void;
  clear(reason?: unknown): void;     // отклоняет ожидающие задачи с QueueClearedError
  onIdle(): Promise<void>;
  onEmpty(): Promise<void>;
  readonly size: number;             // ожидают
  readonly pending: number;          // выполняются
  setConcurrency(n: number): void;
}
function createLimiter(opts?: LimiterOptions): Limiter;

// Параллельный map с лимитом
function mapLimit<I, O>(items: Iterable<I> | AsyncIterable<I>, limit: number,
  fn: (item: I, index: number, signal: AbortSignal) => Promise<O>,
  opts?: { signal?: AbortSignal; stopOnError?: boolean }): Promise<O[]>;

// ---------- Debounce / throttle / latest ----------
interface DebounceOptions {
  leading?: boolean;          // по умолчанию false
  trailing?: boolean;         // по умолчанию true
  maxWait?: number;
  superseded?: 'share' | 'reject'; // share: все вызывающие получают результат последнего; reject: старые получают AbortError
}
type DebouncedFn<A extends unknown[], T> = ((...args: A) => Promise<T>) & {
  cancel(): void; flush(): Promise<T | undefined>; readonly pending: boolean;
};
function debounceAsync<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>, wait: number, opts?: DebounceOptions): DebouncedFn<A, T>;

function throttleAsync<A extends unknown[], T>(
  fn: (...args: [...A, AbortSignal]) => Promise<T>, interval: number,
  opts?: { leading?: boolean; trailing?: boolean }): DebouncedFn<A, T>;

// Аналог switchMap: новый вызов абортит предыдущий, в результат попадает только последний
function latest<A extends unknown[], T>(fn: (...args: [...A, AbortSignal]) => Promise<T>):
  ((...args: A) => Promise<T>) & { cancel(): void };

// Дедупликация одновременных одинаковых вызовов
function dedupe<A extends unknown[], T>(fn: (...args: A) => Promise<T>,
  opts?: { key?: (...args: A) => string; ttl?: number }): (...args: A) => Promise<T>;

// ---------- Утилиты сигналов ----------
function anySignal(...signals: (AbortSignal | undefined)[]): { signal: AbortSignal; dispose(): void };
```

### Пример композиции

```ts
const limiter = createLimiter({ concurrency: 4, rate: { limit: 10, interval: 1000 } });

const fetchUser = limiter.wrap(
  retryable((id: string) => api.getUser(id), { retries: 5, shouldRetry: retryOn.status(429, 503) })
);
```

Слот лимитера держится на время всех ретраев. Если нужно освобождать слот во время backoff, используется обратный порядок: `retryable(limiter.wrap(...))`. Обе схемы описаны в README.

## 5. Архитектура

```
promisepilot/
├─ src/
│  ├─ core/
│  │  ├─ clock.ts          # Clock { now(), setTimeout(), clearTimeout() }, defaultClock
│  │  ├─ errors.ts         # AbortError, TimeoutError, RetryError, StopRetry, QueueClearedError
│  │  ├─ signals.ts        # anySignal (с fallback, если нет AbortSignal.any), throwIfAborted, onAbort с dispose
│  │  └─ sleep.ts
│  ├─ timeout.ts
│  ├─ retry/
│  │  ├─ backoff.ts        # чистые функции расчёта задержки, random инъецируется
│  │  ├─ predicates.ts     # retryOn.*
│  │  ├─ retry-after.ts    # парсинг заголовка: секунды и HTTP-date
│  │  └─ retry.ts
│  ├─ limiter/
│  │  ├─ heap.ts           # приоритетная очередь (бинарная куча, стабильная по порядку вставки)
│  │  ├─ window.ts         # скользящее окно для rate limit (кольцевой буфер меток времени)
│  │  ├─ limiter.ts
│  │  └─ map-limit.ts
│  ├─ timing/
│  │  ├─ debounce.ts
│  │  ├─ throttle.ts
│  │  ├─ latest.ts
│  │  └─ dedupe.ts
│  └─ index.ts
└─ package.json            # exports: ".", "./retry", "./limiter", "./timing"
```

**Ключевые решения:**

- **Управление обработчиками.** Каждое подписывание на `abort` возвращает `dispose`, который вызывается в `finally`. Это главное отличие от многих аналогов, где обработчики копятся на долгоживущем сигнале.
- **`AbortSignal.any`** используется, если доступен (Node 20.3+, современные браузеры). Иначе работает собственная реализация с корректной очисткой. Во всех поддерживаемых версиях Node (20+) он есть, так что fallback нужен для старых браузеров (до Chrome 116, Safari 17.4, Firefox 124).
- **Rate limit** реализован скользящим окном по меткам времени, а не token bucket. Так поведение предсказуемо и совпадает с тем, как лимиты описывают API («не более N за интервал»). Token bucket появится как опция в будущей версии.
- **Приоритеты** реализованы бинарной кучей, при равном приоритете соблюдается FIFO (счётчик вставки как вторичный ключ).
- **Clock-инъекция** позволяет тестировать без глобальных fake timers и даёт пользователям тот же инструмент.
- **Без Node API:** работает в браузере, Deno, Bun, Workers.
- **Бюджет размера** (min+gzip): весь пакет ≤ 4,5 КБ (было 3,5 КБ, изменено в ADR 8); `retry` ≤ 1,2 КБ, `createLimiter` ≤ 1,2 КБ. Бюджет модуля относится к типичному импорту (например, `import { retry } from 'promisepilot/retry'`); подпуть, импортированный целиком (с `retryOn`, `mapLimit`, классами ошибок), имеет свой отдельный лимит в `size-limit`.

## 6. Тест-план

### 6.1 Unit

- **`sleep`/`withTimeout`:** резолв по времени; abort до старта, во время и после; таймаут абортит сигнал, переданный в функцию; исходная ошибка задачи пробрасывается без обёртки.
- **backoff:** таблица ожидаемых задержек для каждой стратегии jitter при фиксированном `random`; ограничение `maxDelay`; отсутствие переполнения при `attempt = 1000`.
- **retry:**
  - успех с первой попытки (`onRetry` не вызван);
  - успех на N-й попытке;
  - исчерпание: `RetryError.attempts.length === retries + 1`;
  - `StopRetry` прекращает ретраи сразу;
  - асинхронный `shouldRetry`;
  - `Retry-After` в секундах и в формате HTTP-date приоритетнее backoff, но ограничен `maxDelay`;
  - `totalTimeout` прерывает во время backoff;
  - abort во время попытки и во время паузы.
- **limiter:**
  - число одновременно выполняемых задач никогда не превышает `concurrency`;
  - rate: в любом окне длиной `interval` стартов не больше `limit`;
  - порядок по приоритету, FIFO при равных;
  - `pause`/`resume`, `clear` отклоняет ожидающих, но не трогает выполняющиеся;
  - `setConcurrency` на лету;
  - `onIdle` и `onEmpty`;
  - abort задачи в очереди удаляет её из очереди, слот не теряется.
- **debounce/throttle/latest/dedupe:**
  - только последний вызов исполняется;
  - режимы `share` и `reject` для superseded;
  - `leading` + `trailing`, `maxWait`, `flush`, `cancel`;
  - `latest` абортит предыдущий сигнал, устаревший результат никогда не резолвится как актуальный;
  - `dedupe` объединяет одновременные вызовы, ошибка не кэшируется.

### 6.2 Property-based (fast-check)

- Генерируются случайные расписания задач (длительности, приоритеты, моменты abort) для limiter. Инварианты: concurrency и rate никогда не нарушены, каждая задача завершается ровно одним исходом, `size + pending` сходится к 0.
- Для `latest` при случайных последовательностях вызовов и времён ответа итоговое значение всегда соответствует последнему вызову.

### 6.3 Утечки и надёжность

- Тест утечки обработчиков: оборачиваем `AbortSignal.prototype.addEventListener` и `removeEventListener` счётчиком, выполняем 10 000 операций с одним долгоживущим сигналом, разница должна быть 0.
- Тест на unhandled rejections: глобальный обработчик `unhandledRejection` проваливает тест. Покрываются все пути отмены.
- Тест памяти (Node, `--expose-gc`): после 100 000 задач через limiter heap возвращается к исходному уровню ±5 %.

### 6.4 Совместимость и CI

- Vitest на Node 22/24, smoke-тест `dist` на Node 20, Bun и Deno, браузеры через Vitest browser mode. Fallback `anySignal` проверяется юнит-тестом с подменой `AbortSignal.any`.
- Типы: `expectTypeOf` проверяет вывод типов аргументов и результатов в `wrap`, `retryable`, `debounceAsync`.
- `publint`, `attw`, `size-limit`.

### 6.5 Бенчмарки

Throughput limiter против `p-limit` и `p-queue` на 100 000 микрозадач; накладные расходы `retry` без ошибок против прямого вызова. Цель: накладные расходы не больше, чем у `p-queue`.

## 7. README для GitHub

````markdown
# 🧭 promisepilot

[![npm](https://img.shields.io/npm/v/promisepilot)](https://www.npmjs.com/package/promisepilot)
[![bundle size](https://img.shields.io/bundlephobia/minzip/promisepilot)](https://bundlephobia.com/package/promisepilot)
[![license](https://img.shields.io/npm/l/promisepilot)](./LICENSE)

**Retry, rate limiting, concurrency, async debounce and timeouts — one coherent API built around `AbortSignal`.** Zero dependencies, ≤ 4.5 kB, runs everywhere.

```bash
npm i promisepilot
```

## Why

You probably have `p-retry`, `p-limit`, `p-throttle`, `lodash.debounce` and a hand-written `sleep` in the same project. They don't share cancellation semantics, some leak abort listeners, and none of them stop a stale search response from overwriting a fresh one. `promisepilot` replaces them with primitives that compose.

## Retry with backoff

```ts
import { retry, retryOn } from 'promisepilot';

const data = await retry(
  async ({ signal }) => {
    const res = await fetch('/api/report', { signal });
    if (!res.ok) throw res;            // throwing a Response is fine
    return res.json();
  },
  { retries: 5, shouldRetry: retryOn.any(retryOn.network(), retryOn.status()) }
);
```

Respects `Retry-After` headers out of the box. Full, equal and decorrelated jitter.

## Concurrency + rate limit

```ts
import { createLimiter } from 'promisepilot';

const limiter = createLimiter({ concurrency: 4, rate: { limit: 10, interval: 1000 } });

const results = await Promise.all(urls.map((url) =>
  limiter.run((signal) => fetch(url, { signal }).then((r) => r.json()))
));
```

Priorities, pause/resume, `onIdle()`, and cancelling a queued task frees its place immediately.

## Async debounce that understands promises

```ts
import { debounceAsync } from 'promisepilot';

const search = debounceAsync(
  (query: string, signal: AbortSignal) => fetch(`/search?q=${query}`, { signal }).then((r) => r.json()),
  300
);

input.oninput = async () => render(await search(input.value)); // stale responses never win
```

## Only the latest result

```ts
import { latest } from 'promisepilot';

const loadTab = latest((id: string, signal: AbortSignal) => api.getTab(id, { signal }));
// switching tabs quickly aborts previous requests automatically
```

## Composition

```ts
const getUser = limiter.wrap(retryable(api.getUser, { retries: 3 }));
```

| You want | Use |
|---|---|
| Hold the slot during backoff | `limiter.wrap(retryable(fn))` |
| Free the slot during backoff | `retryable(limiter.wrap(fn))` |

## Testing your code

Every primitive accepts a `clock`, so you can drive time manually without global fake timers:

```ts
import { createManualClock } from 'promisepilot/testing';
const clock = createManualClock();
const limiter = createLimiter({ rate: { limit: 1, interval: 1000 }, clock });
clock.advance(1000);
```

## API

`sleep` · `withTimeout` · `retry` · `retryable` · `retryOn` · `createLimiter` · `mapLimit` · `debounceAsync` · `throttleAsync` · `latest` · `dedupe` · `anySignal`

Full reference: [docs/api.md](https://github.com/yourname/promisepilot/blob/main/docs/api.md)

## Migrating

| From | To |
|---|---|
| `pRetry(fn, { retries })` | `retry(fn, { retries })` |
| `pLimit(4)(fn)` | `createLimiter({ concurrency: 4 }).run(fn)` |
| `new PQueue({ concurrency, intervalCap, interval })` | `createLimiter({ concurrency, rate: { limit: intervalCap, interval } })` |
| `debounce(asyncFn, 300)` | `debounceAsync(asyncFn, 300)` |

## License

MIT © Your Name
````

## 8. Особенности для npm

```json
{
  "name": "promisepilot",
  "description": "Retry with backoff, rate limiter, concurrency queue, async debounce/throttle, timeouts. AbortSignal-first, zero deps, TS.",
  "keywords": ["retry", "backoff", "rate-limit", "throttle", "debounce", "concurrency", "queue", "timeout", "abortsignal", "promise", "async", "p-limit", "p-retry"],
  "sideEffects": false,
  "exports": {
    ".":         { "types": "./dist/index.d.ts",   "import": "./dist/index.js",   "require": "./dist/index.cjs" },
    "./retry":   { "types": "./dist/retry.d.ts",   "import": "./dist/retry.js",   "require": "./dist/retry.cjs" },
    "./limiter": { "types": "./dist/limiter.d.ts", "import": "./dist/limiter.js", "require": "./dist/limiter.cjs" },
    "./timing":  { "types": "./dist/timing.d.ts",  "import": "./dist/timing.js",  "require": "./dist/timing.cjs" },
    "./testing": { "types": "./dist/testing.d.ts", "import": "./dist/testing.js", "require": "./dist/testing.cjs" }
  }
}
```

Ключевые слова `p-limit` и `p-retry` помогают поиску при миграции. Это допустимая практика, но в README пакет не должен выдавать себя за них.

## 9. PyPI

Прямой порт **не рекомендуется** как первый шаг: в Python ниша плотно занята (`tenacity` для ретраев, `aiolimiter` для rate limit, `asyncio.Semaphore`, `anyio`), и отличие будет слабым. Имя `promisepilot` на PyPI свободно, но слово *promise* для Python-аудитории неестественно.

Если порт всё же нужен, лучше выпустить его под отдельным именем, сфокусированным на единственной дыре в экосистеме: async debounce/throttle/latest для asyncio. Готовое описание на этот случай:

**PyPI summary:** `Debounce, throttle and latest-only for asyncio coroutines, with cancellation that actually cancels.`

````markdown
# promisepilot (asyncio)

Debounce, throttle and "latest-only" wrappers for asyncio coroutines. Superseded calls are cancelled, not left running.

```bash
pip install promisepilot
```

```python
from promisepilot import debounce, latest

@debounce(0.3)
async def search(query: str) -> list[str]:
    return await api.search(query)

@latest
async def load_tab(tab_id: str):
    return await api.get_tab(tab_id)   # previous call is cancelled when a new one starts
```

MIT © Your Name
````

## 10. План расширения

### Этап 1: MVP (v0.1–v0.4)

1. **v0.1:** `sleep`, `withTimeout`, `retry`, `retryable`, `retryOn`, `anySignal`.
2. **v0.2:** `createLimiter` (concurrency, rate, приоритеты), `mapLimit`.
3. **v0.3:** `debounceAsync`, `throttleAsync`, `latest`, `dedupe`.
4. **v0.4:** `promisepilot/testing` (ручной clock), гайд миграции с p-*.

### Этап 2: углубление

- **Circuit breaker** (`createBreaker({ failureThreshold, resetTimeout, halfOpenMax })`) с состояниями closed/open/half-open и событиями. Естественное дополнение к retry, часто пишется вручную.
- **Limiter по ключам:** `run(fn, { key: userId })` с отдельными лимитами на ключ и LRU-очисткой неактивных ключей. Нужен для мульти-тенантных бэкендов и лимитов «на пользователя».
- **Token bucket** как альтернативная стратегия rate limit (`rate: { strategy: 'bucket', capacity, refillPerSec }`) для burst-нагрузки.
- **Адаптивная concurrency** (AIMD, как в TCP): лимитер сам уменьшает параллельность при росте ошибок 429/503 и увеличивает при успехах. Уникальная фича, которой нет у популярных аналогов.
- **Hedged requests:** если первый запрос не ответил за p95, отправить дубль, взять первый ответ и отменить второй.
- **Батчинг (DataLoader-подобный):** `batch(fn, { maxSize, maxWait })` собирает вызовы за окно в один запрос и раздаёт результаты.

### Этап 3: интеграции

- **`promisepilot/fetch`:** `createFetch({ retry, limiter, timeout, dedupe })` возвращает обёрнутый `fetch` с готовыми политиками. Это самый частый сценарий, станет главным примером в README.
- **Распределённый rate limit:** интерфейс `RateStore` (`increment(key, window)`) и отдельные пакеты `@promisepilot/redis`, `@promisepilot/upstash` для бэкендов с несколькими инстансами. Ядро остаётся без зависимостей.
- **Наблюдаемость:** хуки `onEvent` в формате, совместимом с OpenTelemetry (attempt, wait, start, finish), и опциональный `@promisepilot/otel`.
- **React-хуки** в отдельном пакете `@promisepilot/react`: `useDebouncedAsync`, `useLatest` с автоматическим abort при размонтировании.

### Этап 4: продвижение

- Статья «Почему ваш debounce возвращает старые результаты» с интерактивной демонстрацией гонки.
- Сравнительная таблица с p-* и bottleneck (размер, отмена, утечки, композиция) с воспроизводимыми бенчмарками в репозитории.
- Codemod (`npx promisepilot-migrate`) на jscodeshift для автоматической замены `p-retry` и `p-limit`.

### Метрики

Загрузки в неделю, число зависимых пакетов, issues с багами отмены и утечек (цель: ноль открытых), размер бандла не растёт выше бюджета.
