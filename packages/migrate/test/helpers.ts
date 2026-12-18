import jscodeshift, { type API } from 'jscodeshift'
import transform, { type TransformOptions } from '../src/transform'

export interface Run {
  output: string | undefined
  reports: string[]
  stats: Record<string, number>
}

/** Runs the transform on one source, as jscodeshift's worker would. */
export function run(path: string, source: string, options: TransformOptions = {}): Run {
  const reports: string[] = []
  const stats: Record<string, number> = {}
  const api: API = {
    j: jscodeshift,
    jscodeshift,
    stats: (name, quantity = 1) => {
      stats[name] = (stats[name] ?? 0) + quantity
    },
    report: (msg) => reports.push(msg),
  }
  return { output: transform({ path, source }, api, options), reports, stats }
}
