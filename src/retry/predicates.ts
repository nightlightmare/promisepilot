type Predicate = (err: unknown) => boolean

const NETWORK_MESSAGE =
  /^(failed to fetch|fetch failed|load failed|network ?error|network request failed)/i
const NETWORK_CODE =
  /^(ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|EPIPE|ENOTFOUND|ENETUNREACH|EHOSTUNREACH|EAI_AGAIN|UND_ERR_(SOCKET|CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT))$/

type ErrorLike = {
  name?: unknown
  message?: unknown
  code?: unknown
  cause?: { code?: unknown }
  status?: unknown
  statusCode?: unknown
  response?: { status?: unknown }
}

/** Ready-made `shouldRetry` predicates. */
export const retryOn: {
  /** Network failures: fetch `TypeError`s, transient socket error codes, and timeouts. */
  network(): Predicate
  /** HTTP status on the error (`status`, `statusCode` or `response.status`). Defaults to 408, 425, 429, 500, 502, 503, 504. */
  status(...codes: number[]): Predicate
  /** Matches when any of the predicates does. */
  any(...preds: Predicate[]): Predicate
} = {
  network: () => (err) => {
    const e = err as ErrorLike | null | undefined
    if (!e || typeof e != 'object') return false
    return (
      e.name == 'TimeoutError' ||
      (e instanceof TypeError && NETWORK_MESSAGE.test(String(e.message))) ||
      NETWORK_CODE.test(String(e.code ?? e.cause?.code))
    )
  },
  status:
    (...codes) =>
    (err) => {
      const e = err as ErrorLike | null | undefined
      if (!e || typeof e != 'object') return false
      const s = e.status ?? e.statusCode ?? e.response?.status
      return (codes.length ? codes : [408, 425, 429, 500, 502, 503, 504]).includes(s as number)
    },
  any:
    (...preds) =>
    (err) =>
      preds.some((p) => p(err)),
}
