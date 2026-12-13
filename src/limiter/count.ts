/** Throws `RangeError: Invalid <what>`. */
export const fail = (what: string): never => {
  throw new RangeError(`Invalid ${what}`)
}

/** Returns `n` if it is an integer ≥ 1 (or `Infinity` when allowed), else throws `RangeError`. */
export const count = (n: number, what: string, infinite?: boolean): number =>
  n >= 1 && (Number.isInteger(n) || (infinite && n === Infinity)) ? n : fail(what)
