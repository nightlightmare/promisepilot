import { fail } from '../core/range'

export { fail }

/** Returns `n` if it is an integer ≥ 1 (or `Infinity` when allowed), else throws `RangeError`. */
export const count = (n: number, what: string, infinite?: boolean): number =>
  n >= 1 && (Number.isInteger(n) || (infinite && n === Infinity)) ? n : fail(what)
