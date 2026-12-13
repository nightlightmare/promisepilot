/** Throws `RangeError: Invalid <what>`. */
export const fail = (what: string): never => {
  throw new RangeError(`Invalid ${what}`)
}

/** Returns `ms` if it is a finite number ≥ 0, else throws `RangeError`. */
export const delay = (ms: number, what: string): number =>
  ms >= 0 && ms < Infinity ? ms : fail(what)
