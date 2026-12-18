// Publishes and releases every public workspace package (ADR 29). Run by .github/workflows/release.yml
// on every push to main; no dependencies, so it runs before `pnpm install`.
//
// For each non-private package under packages/ (except a new one still at 0.0.0), in dependency
// order (the core first), two
// independent steps:
//   - publish, when `npm view <name>@<version> version` does not print the version: `pnpm pack`
//     (rewrites `workspace:` ranges, runs `prepack`), fail if the packed package.json still
//     contains `workspace:`, then `npm publish <tarball>` (npm does the OIDC exchange; provenance
//     and `access: public` come from publishConfig);
//   - release, when `gh release view <name>@<version>` fails (for the core, `v<version>` too: the
//     tag scheme before the workspace): create the release, tagged
//     `<name>@<version>` on $GITHUB_SHA, with that version's section of the package's CHANGELOG.md.
// A re-run therefore finishes whatever an earlier run left, and a version first published by hand
// only gets its tag and release.
//
//   node scripts/release.mjs --dry-run   print the plan, write nothing (no pnpm/npm/gh writes)
//   node scripts/release.mjs             do it (needs built packages, npm >= 11.5.1, GH_TOKEN)
//
// With $GITHUB_OUTPUT set, both modes append `work=true|false` to it, so the workflow installs and
// builds only when some package needs work.
import { spawnSync } from 'node:child_process'
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * Non-private, versioned (not `0.0.0`) packages in dependency order: a package comes after every workspace package it
 * lists in `dependencies` or `peerDependencies`. Ties keep the order of `packages` (sorted by
 * directory). Throws on a cycle.
 *
 * @param {{ dir: string, manifest: Record<string, any> }[]} packages
 */
export function orderPackages(packages) {
  // `0.0.0` is a new package waiting for its first version PR (changesets starts it at 0.1.0).
  const pub = packages.filter((p) => !p.manifest.private && p.manifest.version !== '0.0.0')
  const names = new Set(pub.map((p) => p.manifest.name))
  const deps = new Map(
    pub.map((p) => [
      p.manifest.name,
      Object.keys({ ...p.manifest.dependencies, ...p.manifest.peerDependencies }).filter(
        (d) => names.has(d) && d !== p.manifest.name,
      ),
    ]),
  )
  const done = new Set()
  const ordered = []
  while (ordered.length < pub.length) {
    const next = pub.find(
      (p) => !done.has(p.manifest.name) && deps.get(p.manifest.name).every((d) => done.has(d)),
    )
    if (!next) {
      const left = pub.filter((p) => !done.has(p.manifest.name)).map((p) => p.manifest.name)
      throw new Error(`Dependency cycle between packages: ${left.join(', ')}`)
    }
    done.add(next.manifest.name)
    ordered.push(next)
  }
  return ordered
}

/**
 * The body of the `## <version>` section of a changesets CHANGELOG.md, without its heading, up to
 * the next `## ` heading. Throws when the version has no section or the section is empty.
 *
 * @param {string} changelog
 * @param {string} version
 */
export function changelogSection(changelog, version) {
  const lines = changelog.split(/\r?\n/)
  const start = lines.findIndex((l) => l.trimEnd() === `## ${version}`)
  if (start === -1) throw new Error(`CHANGELOG.md has no "## ${version}" section`)
  let end = lines.findIndex((l, i) => i > start && l.startsWith('## '))
  if (end === -1) end = lines.length
  const body = lines
    .slice(start + 1, end)
    .join('\n')
    .trim()
  if (!body) throw new Error(`CHANGELOG.md section "## ${version}" is empty`)
  return `${body}\n`
}

/**
 * Throws when a packed package.json still contains the `workspace:` protocol, which npm would
 * publish as is.
 *
 * @param {string} manifestText the package.json inside the tarball
 * @param {string} name
 */
export function assertNoWorkspaceProtocol(manifestText, name) {
  if (manifestText.includes('workspace:')) {
    throw new Error(`${name}: the packed package.json still contains a "workspace:" range`)
  }
}

/** The tag and GitHub release name of a package version. */
export const tagOf = (name, version) => `${name}@${version}`

/**
 * Every tag a release of this version may already have: `<name>@<version>`, and for the core the
 * `v<version>` tags used before the workspace (v0.1.0), so those versions are not released twice.
 */
export const releaseTagsOf = (name, version) =>
  name === 'promisepilot' ? [tagOf(name, version), `v${version}`] : [tagOf(name, version)]

/**
 * Runs a command without a shell. Returns `{ ok, stdout }`; with `check`, throws when it fails.
 *
 * @typedef {(cmd: string, args: string[], opts?: { cwd?: string, check?: boolean }) => { ok: boolean, stdout: string }} Exec
 * @type {Exec}
 */
export const exec = (cmd, args, { cwd, check = false } = {}) => {
  const r = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', check ? 'inherit' : 'pipe'],
  })
  const ok = r.status === 0
  if (check && !ok) {
    throw new Error(`\`${cmd} ${args.join(' ')}\` failed${r.error ? `: ${r.error.message}` : ''}`)
  }
  return { ok, stdout: r.stdout ?? '' }
}

/** Reads every packages/<dir>/package.json under `root`, sorted by directory. */
export function readPackages(root) {
  const dir = join(root, 'packages')
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .toSorted()
    .flatMap((name) => {
      try {
        const manifest = JSON.parse(readFileSync(join(dir, name, 'package.json'), 'utf8'))
        return [{ dir: join(dir, name), manifest }]
      } catch (error) {
        if (error.code === 'ENOENT') return []
        throw error
      }
    })
}

/**
 * Decides, for each package in order, whether it needs publishing and/or a release. Read-only:
 * runs `npm view` and `gh release view`.
 *
 * @param {{ dir: string, manifest: Record<string, any> }[]} packages in release order
 * @param {Exec} run
 */
export function plan(packages, run) {
  return packages.map((pkg) => {
    const { name, version } = pkg.manifest
    const tag = tagOf(name, version)
    const view = run('npm', ['view', tag, 'version'])
    const publish = !(view.ok && view.stdout.trim() === version)
    const release = !releaseTagsOf(name, version).some((t) => run('gh', ['release', 'view', t]).ok)
    return { ...pkg, name, version, tag, publish, release }
  })
}

/**
 * Publishes and releases what `steps` asks for, in order; stops at the first failure.
 *
 * @param {ReturnType<typeof plan>} steps
 * @param {{ run: Exec, sha: string, readTarball?: (tgz: string) => string, log?: (s: string) => void }} opts
 */
export function execute(steps, { run, sha, readTarball = readPackedManifest, log = console.log }) {
  for (const step of steps) {
    if (step.publish) {
      const out = mkdtempSync(join(tmpdir(), 'release-'))
      try {
        run('pnpm', ['pack', '--pack-destination', out], { cwd: step.dir, check: true })
        const tgz = readdirSync(out).find((f) => f.endsWith('.tgz'))
        if (!tgz) throw new Error(`${step.name}: pnpm pack produced no tarball`)
        assertNoWorkspaceProtocol(readTarball(join(out, tgz)), step.name)
        run('npm', ['publish', join(out, tgz)], { cwd: step.dir, check: true })
        log(`published ${step.tag}`)
      } finally {
        rmSync(out, { recursive: true, force: true })
      }
    }
    if (step.release) {
      const notes = changelogSection(
        readFileSync(join(step.dir, 'CHANGELOG.md'), 'utf8'),
        step.version,
      )
      const dir = mkdtempSync(join(tmpdir(), 'release-notes-'))
      try {
        const file = join(dir, 'notes.md')
        writeFileSync(file, notes)
        run(
          'gh',
          [
            'release',
            'create',
            step.tag,
            '--target',
            sha,
            '--title',
            step.tag,
            '--notes-file',
            file,
          ],
          { check: true },
        )
        log(`released ${step.tag}`)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  }
}

/** The package.json inside a `pnpm pack` tarball (every entry sits under `package/`). */
function readPackedManifest(tgz) {
  return exec('tar', ['-xzOf', tgz, 'package/package.json'], { check: true }).stdout
}

/**
 * One line per new package still at `0.0.0`: neither published nor released until its first
 * version PR (the maintainer publishes `0.0.0` by hand, ADR 29).
 *
 * @param {{ dir: string, manifest: Record<string, any> }[]} packages
 */
export function skippedPackages(packages) {
  return packages
    .filter((p) => !p.manifest.private && p.manifest.version === '0.0.0')
    .map((p) => `${p.manifest.name}@0.0.0: skipped (new package, waits for its first version PR)`)
}

function describe(step) {
  const todo = [step.publish && 'publish', step.release && 'release'].filter(Boolean)
  return `${step.tag}: ${todo.length ? todo.join(' + ') : 'nothing to do'}`
}

/** CLI entry point. */
export function main(argv = process.argv.slice(2), env = process.env, run = exec) {
  const dryRun = argv.includes('--dry-run')
  const root = fileURLToPath(new URL('..', import.meta.url))
  const packages = readPackages(root)
  const steps = plan(orderPackages(packages), run)
  for (const step of steps) console.log(describe(step))
  for (const line of skippedPackages(packages)) console.log(line)
  const work = steps.some((s) => s.publish || s.release)
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `work=${work}\n`)
  if (dryRun || !work) return
  if (!env.GITHUB_SHA) throw new Error('GITHUB_SHA is not set')
  execute(steps, { run, sha: env.GITHUB_SHA })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
}
