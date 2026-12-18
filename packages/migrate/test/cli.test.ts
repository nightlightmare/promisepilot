import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  appendFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { build } from 'tsdown'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { gitStatus, main, type Deps } from '../src/cli'
import type { FileCounts } from '../src/summary'
import type { FileRecord, TransformOptions } from '../src/transform'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const fixtures = join(import.meta.dirname, 'fixtures/p-debounce')

const temp = mkdtempSync(join(tmpdir(), 'migrate-cli-test-'))
afterAll(() => rmSync(temp, { recursive: true, force: true }))

/** A temporary directory, optionally with a `.gitignore`. */
const dir = (name: string, gitignore = false) => {
  const path = join(temp, name)
  mkdirSync(path, { recursive: true })
  if (gitignore) writeFileSync(join(path, '.gitignore'), 'dist/\n')
  return path
}

interface Call {
  transformPath: string
  paths: string[]
  options: TransformOptions
}

/** `main` with a fake runner and captured output. */
async function cli(
  argv: string[],
  {
    counts = { ok: 0, nochange: 0, skip: 0, error: 0 } as FileCounts | null,
    records = [] as FileRecord[],
    status = null as string | null,
    cwd = dir('plain'),
  } = {},
) {
  const calls: Call[] = []
  const gitDirs: string[] = []
  let stdout = ''
  let stderr = ''
  const deps: Deps = {
    runner: {
      run(transformPath, paths, options) {
        calls.push({ transformPath, paths, options })
        for (const r of records) appendFileSync(options.promisepilotLog!, `${JSON.stringify(r)}\n`)
        return counts ? Promise.resolve(counts) : undefined
      },
    },
    git: (d) => {
      gitDirs.push(d)
      return status
    },
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
    cwd,
    transformPath: '/built/transform.cjs',
  }
  const code = await main(argv, deps)
  return { code, calls, gitDirs, stdout, stderr, options: calls[0]?.options }
}

describe('flags', () => {
  test.each([['--help'], ['-h']])('%s prints the usage and exits 0', async (flag) => {
    const r = await cli([flag])
    expect(r.code).toBe(0)
    expect(r.stdout).toMatch(/^Usage: promisepilot-migrate \[options\] \[paths\.\.\.\]/)
    for (const name of ['--dry', '--print', '--only', '--parser', '--extensions'])
      expect(r.stdout).toContain(name)
    expect(r.calls).toEqual([])
  })

  test.each([['--version'], ['-v']])('%s prints the version', async (flag) => {
    const r = await cli([flag])
    expect(r.code).toBe(0)
    expect(r.stdout).toBe(`${pkg.version}\n`)
  })

  test('defaults: the current directory, every library, parser by extension', async () => {
    const cwd = dir('defaults', true)
    const r = await cli([], { cwd })
    expect(r.code).toBe(0)
    expect(r.calls).toHaveLength(1)
    expect(r.calls[0]!.transformPath).toBe('/built/transform.cjs')
    expect(r.calls[0]!.paths).toEqual([relative(process.cwd(), cwd)])
    expect(r.options).toEqual({
      dry: false,
      print: false,
      runInBand: false,
      silent: false,
      verbose: 0,
      babel: false,
      extensions: 'js,jsx,mjs,cjs,ts,tsx,mts,cts',
      ignorePattern: ['**/node_modules/**'],
      gitignore: true,
      promisepilotLog: expect.stringMatching(/files\.jsonl$/),
    })
  })

  test('every option maps to the runner', async () => {
    const cwd = dir('all')
    const r = await cli(
      [
        'src',
        'lib/a.js',
        '-d',
        '--only',
        'p-debounce, p-limit',
        '--parser=tsx',
        '--extensions',
        '.ts, tsx,,',
        '--ignore-pattern',
        '**/generated/**',
        '--ignore-pattern=*.d.ts',
        '--run-in-band',
        '--silent',
      ],
      { cwd },
    )
    expect(r.code).toBe(0)
    expect(r.calls[0]!.paths).toEqual(
      ['src', 'lib/a.js'].map((p) => relative(process.cwd(), join(cwd, p))),
    )
    expect(r.options).toMatchObject({
      dry: true,
      print: false,
      runInBand: true,
      silent: true,
      extensions: 'ts,tsx',
      ignorePattern: ['**/node_modules/**', '**/generated/**', '*.d.ts'],
      gitignore: false,
      only: 'p-debounce,p-limit',
      promisepilotParser: 'tsx',
    })
  })

  test('a path that is the working directory is passed as .', async () => {
    const r = await cli(['--dry'], { cwd: process.cwd() })
    expect(r.calls[0]!.paths).toEqual(['.'])
  })

  test('--print prints and implies --dry', async () => {
    const r = await cli(['-p'])
    expect(r.options).toMatchObject({ dry: true, print: true })
  })

  test.each([
    [['--bogus'], /Unknown option '--bogus'/],
    [['--only'], /--only/],
    [['--only', 'p-map'], /--only: unknown package 'p-map'/],
    [['--parser', 'espree'], /--parser: unknown parser 'espree'/],
    [['--extensions', ' , .'], /--extensions: give at least one extension/],
    [['--dry=yes'], /--dry/],
  ])('usage error %j exits 2', async (argv, message) => {
    const r = await cli(argv)
    expect(r.code).toBe(2)
    expect(r.stderr).toMatch(message)
    expect(r.stderr).toContain('Run promisepilot-migrate --help for usage.')
    expect(r.calls).toEqual([])
  })
})

describe('git guard', () => {
  test('a dirty tree is refused without --force', async () => {
    const cwd = dir('dirty')
    const r = await cli([], { status: ' M src/a.js\n', cwd })
    expect(r.code).toBe(2)
    expect(r.stderr).toMatch(/uncommitted changes.*--force/s)
    expect(r.gitDirs).toEqual([cwd])
    expect(r.calls).toEqual([])
  })

  test.each([['--dry'], ['--print'], ['--force']])('%s runs on a dirty tree', async (flag) => {
    const r = await cli([flag], { status: ' M src/a.js\n' })
    expect(r.code).toBe(0)
    expect(r.calls).toHaveLength(1)
  })

  test.each([
    ['a clean tree', ''],
    ['not a git repository', null],
  ])('%s runs', async (_, status) => {
    const r = await cli([], { status })
    expect(r.code).toBe(0)
    expect(r.calls).toHaveLength(1)
  })

  test('git runs in the first path, or the directory of a file or missing path', async () => {
    const cwd = dir('guard')
    mkdirSync(join(cwd, 'src'))
    writeFileSync(join(cwd, 'src/a.js'), '')
    expect((await cli(['src', 'other'], { cwd })).gitDirs).toEqual([join(cwd, 'src')])
    expect((await cli(['src/a.js'], { cwd })).gitDirs).toEqual([join(cwd, 'src')])
    expect((await cli(['missing/b.js'], { cwd })).gitDirs).toEqual([join(cwd, 'missing')])
  })

  test('gitStatus: the porcelain status in a repository, null outside one', () => {
    expect(typeof gitStatus(import.meta.dirname)).toBe('string')
    expect(gitStatus(dir('no-repo'))).toBeNull()
  })
})

describe('summary and exit codes', () => {
  const records: FileRecord[] = [
    {
      file: 'src/b.ts',
      converted: ['p-debounce'],
      imported: ['p-debounce'],
      todos: [
        { kind: 'debounce-other', line: 9 },
        { kind: 'debounce-fn-signal', line: 4 },
      ],
    },
    {
      file: 'src/a.ts',
      converted: ['p-debounce'],
      imported: [],
      todos: [{ kind: 'debounce-fn-signal', line: 12 }],
    },
    { file: 'src/c.js', converted: [], imported: ['p-debounce', 'p-retry'], todos: [] },
  ]

  test('counts, TODOs by kind with places, still imported, notes, next steps', async () => {
    const counts = { ok: 2, nochange: 1, skip: 4, error: 0 }
    const r = await cli([], { counts, records })
    expect(r.code).toBe(0)
    expect(r.stdout.split('\n')).toEqual([
      '',
      'promisepilot-migrate',
      '  Files: 2 changed, 1 unchanged, 4 skipped (no source package), 0 failed',
      '  TODOs: 3',
      expect.stringContaining('debounce-fn-signal (2): fn now gets an AbortSignal'),
      '      src/a.ts:12',
      '      src/b.ts:4',
      expect.stringContaining('debounce-other (1): this use of p-debounce'),
      '      src/b.ts:9',
      '  Still imported: p-retry (1 file)',
      '  Still imported: p-debounce (2 files)',
      '  Notes:',
      expect.stringContaining('    p-debounce: a newer invocation now aborts'),
      '  Next steps:',
      '    1. Install promisepilot (npm install promisepilot)',
      '    2. Run your formatter and type checker on the changed files',
      expect.stringContaining('    3. Resolve the TODO(promisepilot-migrate) comments'),
      '',
    ])
  })

  test('packages no longer imported anywhere are listed for removal', async () => {
    const r = await cli(['--dry'], {
      counts: { ok: 1, nochange: 0, skip: 0, error: 0 },
      records: [records[1]!],
    })
    expect(r.stdout).toContain('promisepilot-migrate (dry run: no file was written)')
    expect(r.stdout).toContain('Files: 1 would change')
    expect(r.stdout).toContain(
      '2. Remove p-debounce from package.json: no file imports it any more',
    )
    expect(r.stdout).not.toContain('Still imported')
  })

  test('nothing to migrate', async () => {
    const r = await cli([], { counts: { ok: 0, nochange: 0, skip: 3, error: 0 } })
    expect(r.stdout).toContain('  TODOs: 0\n  Nothing to migrate.\n')
    expect(r.stdout).not.toContain('Notes')
  })

  test('exit 1 when a file failed', async () => {
    const r = await cli([], { counts: { ok: 0, nochange: 0, skip: 0, error: 1 } })
    expect(r.code).toBe(1)
    expect(r.stdout).toContain('0 skipped (no source package), 1 failed')
  })

  test('exit 1 when the runner cannot find the transform', async () => {
    const r = await cli([], { counts: null })
    expect(r.code).toBe(1)
    expect(r.stderr).toContain('the transform is missing: /built/transform.cjs')
  })
})

describe('default dependencies', () => {
  test('stdout and stderr are the process streams', async () => {
    const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true)
    const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    try {
      expect(await main(['--version'])).toBe(0)
      expect(await main(['--bogus'])).toBe(2)
      expect(out).toHaveBeenCalledWith(`${pkg.version}\n`)
      expect(err).toHaveBeenCalledWith(expect.stringContaining("Unknown option '--bogus'"))
    } finally {
      out.mockRestore()
      err.mockRestore()
    }
  })

  describe('one real run in band on a temporary directory', () => {
    let transformPath: string
    beforeAll(async () => {
      // The runner's worker `require`s the transform, so it needs the CommonJS build.
      const outDir = dir('build')
      await build({
        config: false,
        entry: { transform: join(import.meta.dirname, '../src/transform.ts') },
        format: 'cjs',
        platform: 'node',
        outDir,
        dts: false,
        logLevel: 'silent',
      })
      transformPath = join(outDir, 'transform.cjs')
    }, 60_000)

    test('rewrites the files, skips others, fails on a parse error, prints the summary', async () => {
      const cwd = dir('real')
      const cases = ['inline-fn.input.js', 'reference-fn.input.ts', 'no-p-debounce.input.js']
      for (const name of cases) copyFileSync(join(fixtures, name), join(cwd, name))
      mkdirSync(join(cwd, 'node_modules/p-debounce'), { recursive: true })
      writeFileSync(join(cwd, 'node_modules/p-debounce/index.js'), "import x from 'p-debounce'\n")
      writeFileSync(join(cwd, 'broken.js'), "import pDebounce from 'p-debounce'\nconst = 1\n")

      let output = ''
      const write = vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
        output += String(text)
        return true
      })
      let code
      try {
        code = await main(['--run-in-band', '.'], { cwd, transformPath, git: () => null })
      } finally {
        write.mockRestore()
      }

      expect(code).toBe(1)
      for (const name of cases.slice(0, 2)) {
        const expected = readFileSync(join(fixtures, name.replace('.input.', '.output.')), 'utf8')
        expect(readFileSync(join(cwd, name), 'utf8')).toBe(expected)
      }
      expect(readFileSync(join(cwd, cases[2]!), 'utf8')).toBe(
        readFileSync(join(fixtures, cases[2]!), 'utf8'),
      )
      expect(output).toContain(
        'Files: 2 changed, 0 unchanged, 1 skipped (no source package), 1 failed',
      )
      expect(output).toMatch(/debounce-fn-signal \(2\)[^\n]*\n\s+\S*reference-fn\.input\.ts:7\n/)
      expect(output).not.toContain('Remove p-debounce')
    })
  })
})
