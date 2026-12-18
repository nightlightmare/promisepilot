import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { isLibrary, LIBRARIES } from './lib/libraries'
import { summary, type FileCounts } from './summary'
import type { FileRecord, TransformOptions } from './transform'

// Not named `require`, so the bundler leaves these run-time loads alone.
const load = createRequire(import.meta.url)

/** What `main` needs from the outside world; tests inject their own. */
export interface Deps {
  /** jscodeshift's documented runner, `require('jscodeshift/src/Runner')`. */
  runner: {
    run(
      transformPath: string,
      paths: string[],
      options: TransformOptions,
    ): Promise<FileCounts> | undefined
  }
  /** `git status --porcelain` in `dir`; `null` when `dir` is not in a git repository. */
  git(dir: string): string | null
  stdout(text: string): void
  stderr(text: string): void
  cwd: string
  /** The built CommonJS transform the runner's workers `require`. */
  transformPath: string
}

/** `git status --porcelain` in `dir`, or `null` outside a repository (or without git). */
export function gitStatus(dir: string): string | null {
  try {
    return execFileSync('git', ['status', '--porcelain'], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch {
    return null
  }
}

const defaults = (): Deps => ({
  runner: { run: (...args) => load('jscodeshift/src/Runner').run(...args) },
  git: gitStatus,
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  cwd: process.cwd(),
  transformPath: fileURLToPath(new URL('transform.cjs', import.meta.url)),
})

const PARSERS = ['babel', 'ts', 'tsx', 'flow']
const EXTENSIONS = 'js,jsx,mjs,cjs,ts,tsx,mts,cts'

const HELP = `Usage: promisepilot-migrate [options] [paths...]

Rewrites p-retry, p-limit, p-throttle and p-debounce code to promisepilot. A construct is
rewritten only when the result behaves the same; anything else stays as it was with a
// TODO(promisepilot-migrate): comment. Paths are files or directories (default: .).

Options:
  -d, --dry                   change nothing, report what would change
  -p, --print                 print the transformed sources (implies --dry)
      --only <list>           comma-separated subset of ${LIBRARIES.join(',')}
      --parser <name>         force a parser: ${PARSERS.join(', ')} (default: by extension)
      --extensions <list>     file extensions to process (default: ${EXTENSIONS})
      --ignore-pattern <glob> skip matching files (repeatable); node_modules and
                              .gitignore'd files are always skipped
      --run-in-band           run in one process (for debugging)
      --force                 run on a git tree with uncommitted changes
      --silent                no progress lines, only the summary
  -h, --help                  show this help
  -v, --version               show the version

Exit codes: 0 done (TODOs included), 1 a file failed to parse or transform,
2 usage error or uncommitted changes.
`

class UsageError extends Error {}

function parse(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      dry: { type: 'boolean', short: 'd' },
      print: { type: 'boolean', short: 'p' },
      only: { type: 'string' },
      parser: { type: 'string' },
      extensions: { type: 'string' },
      'ignore-pattern': { type: 'string', multiple: true },
      'run-in-band': { type: 'boolean' },
      force: { type: 'boolean' },
      silent: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  })
  const only = values.only?.split(',').map((s) => s.trim())
  const unknown = only?.find((name) => !isLibrary(name))
  if (unknown !== undefined)
    throw new UsageError(`--only: unknown package '${unknown}' (use ${LIBRARIES.join(',')})`)
  if (values.parser !== undefined && !PARSERS.includes(values.parser))
    throw new UsageError(`--parser: unknown parser '${values.parser}' (use ${PARSERS.join(', ')})`)
  const extensions = values.extensions
    ?.split(',')
    .map((ext) => ext.trim().replace(/^\./, ''))
    .filter(Boolean)
    .join(',')
  if (extensions === '') throw new UsageError('--extensions: give at least one extension')
  return { values, only, extensions, paths: positionals.length ? positionals : ['.'] }
}

/** The directory `git status` runs in: the first path's, or the path itself if it is one. */
const gitDir = (path: string) =>
  existsSync(path) && statSync(path).isDirectory() ? path : dirname(path)

/**
 * The CLI (ADR 41, design Q51–Q55). Resolves with the exit code: `0` when no file failed, `1`
 * when a file failed to parse or transform, `2` on a usage error or a dirty git tree.
 */
export async function main(argv: string[], deps: Partial<Deps> = {}): Promise<number> {
  const { runner, git, stdout, stderr, cwd, transformPath } = { ...defaults(), ...deps }
  let args
  try {
    args = parse(argv)
  } catch (error) {
    stderr(`promisepilot-migrate: ${(error as Error).message}\n`)
    stderr('Run promisepilot-migrate --help for usage.\n')
    return 2
  }
  const { values, only, extensions } = args
  if (values.help) {
    stdout(HELP)
    return 0
  }
  if (values.version) {
    stdout(`${load('../package.json').version}\n`)
    return 0
  }

  const dry = !!(values.dry || values.print)
  const paths = args.paths.map((p) => relative(process.cwd(), resolve(cwd, p)) || '.')
  if (!dry && !values.force) {
    const status = git(gitDir(resolve(cwd, args.paths[0]!)))
    if (status) {
      stderr(
        'promisepilot-migrate: the git working tree has uncommitted changes. Commit or stash ' +
          'them first, so you can review and revert what the codemod does, or pass --force ' +
          '(or --dry to only see what would change).\n',
      )
      return 2
    }
  }

  const dir = mkdtempSync(join(tmpdir(), 'promisepilot-migrate-'))
  const log = join(dir, 'files.jsonl')
  try {
    const options: TransformOptions = {
      dry,
      print: !!values.print,
      runInBand: !!values['run-in-band'],
      silent: !!values.silent,
      verbose: 0,
      babel: false,
      extensions: extensions ?? EXTENSIONS,
      ignorePattern: ['**/node_modules/**', ...(values['ignore-pattern'] ?? [])],
      // The runner reads `.gitignore` from the working directory and fails when there is none.
      gitignore: existsSync(join(cwd, '.gitignore')),
      ...(only && { only: only.join(',') }),
      ...(values.parser && { promisepilotParser: values.parser }),
      promisepilotLog: log,
    }
    const counts = await runner.run(transformPath, paths, options)
    if (!counts) {
      stderr(`promisepilot-migrate: the transform is missing: ${transformPath}\n`)
      return 1
    }
    const records: FileRecord[] = existsSync(log)
      ? readFileSync(log, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : []
    stdout(summary(counts, records, dry))
    return counts.error ? 1 : 0
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
