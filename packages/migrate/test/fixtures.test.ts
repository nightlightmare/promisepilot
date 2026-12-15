import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { run } from './helpers'

// Fixture pairs `test/fixtures/<library>/<case>.input.<ext>` → `.output.<ext>` (design Q58). An
// input without an output must be skipped untouched. `UPDATE_FIXTURES=1` writes the outputs
// instead of comparing (review the diff before committing).
const root = join(import.meta.dirname, 'fixtures')
const update = process.env.UPDATE_FIXTURES === '1'

export const fixtures = readdirSync(root).flatMap((library) =>
  readdirSync(join(root, library))
    .filter((f) => f.includes('.input.'))
    .sort()
    .map((f) => {
      const input = join(root, library, f)
      return { library, name: f, input, output: input.replace('.input.', '.output.') }
    }),
)

describe.each(fixtures)('$library/$name', ({ input, output }) => {
  test('transforms to the output fixture', () => {
    const result = run(input, readFileSync(input, 'utf8')).output
    if (update && result !== undefined) writeFileSync(output, result)
    if (!existsSync(output)) return expect(result).toBeUndefined()
    expect(result).toBe(readFileSync(output, 'utf8'))
  })

  test('is idempotent: the output is a fixed point', () => {
    if (!existsSync(output)) return
    const source = readFileSync(output, 'utf8')
    expect(run(output, source).output ?? source).toBe(source)
  })
})
