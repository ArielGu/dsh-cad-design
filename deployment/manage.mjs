// Run from a dedicated installation directory containing the locked DSH runtime.
import { workspaceConfig } from '../bundles/dsh-ai-design/src/runtime/catalog.ts'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  rmSync,
  realpathSync,
  lstatSync,
  readdirSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
const [op, input, expected, ...flags] = process.argv.slice(2)
const root = realpathSync('.'),
  home = join(root, 'home'),
  profile = join(home, 'profiles/web')
const name = 'dsh-ai-design',
  modules = join(profile, 'node_modules'),
  dest = join(modules, name)
const read = (path) => JSON.parse(readFileSync(path, 'utf8'))
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
function contents(dir) {
  const hash = createHash('sha256')
  for (const f of readdirSync(dir, { recursive: true }).sort()) {
    const path = join(dir, f)
    const entry = lstatSync(path)
    if (entry.isDirectory()) continue
    assert(entry.isFile(), 'Invalid package entry')
    if (f !== '.release.json')
      hash.update(JSON.stringify([f, digest(readFileSync(path))]))
  }
  return hash.digest('hex')
}
function verifyInstalled() {
  const info = read(join(dest, '.release.json'))
  assert.equal(info.version, read(join(dest, 'package.json')).version)
  assert.equal(contents(dest), info.contents, 'Installed Bundle changed')
  return info
}
const runtime = join(root, 'node_modules/@deepseek-ai')
assert.equal(process.versions.node.split('.')[0], '24')
for (const dep of ['dsh', 'dsh-tools'])
  assert.equal(read(join(runtime, dep, 'package.json')).version, '0.3.0-rc.2')
const bin = join(runtime, 'dsh/lib/bin.js')
const lock = new DatabaseSync(join(root, '.install.sqlite'))
lock.exec('BEGIN EXCLUSIVE')
try {
  const { initProfile } = await import(
    pathToFileURL(join(runtime, 'dsh-app-boot/lib/index.js'))
  )
  const { PROFILE_TEMPLATES } = await import(
    pathToFileURL(join(runtime, 'dsh-official-bundles/lib/index.js'))
  )
  initProfile(profile, PROFILE_TEMPLATES.web.bundles)
  const path = join(profile, 'package.json'),
    profileDoc = read(path)
  const layers = profileDoc.dsh.profile.bundles.filter((id) => id !== name)
  if (op === 'status') {
    assert.equal(
      profileDoc.dsh.profile.bundles.filter((id) => id === name).length,
      1,
      'Bundle not installed',
    )
    console.log(JSON.stringify(verifyInstalled()))
  } else if (op === 'start') {
    assert(
      profileDoc.dsh.profile.bundles.includes(name),
      'Bundle not installed',
    )
    verifyInstalled()
    const { launch, openProject, serve } = await import(
      pathToFileURL(join(dest, 'launch.mjs')).href
    )
    if (input === '--workspace') {
      assert(
        expected && flags.length === 1 && flags[0] === '--production',
        'Expected start --workspace <file> --production',
      )
      const { project, workspace } = await workspaceConfig(resolve(expected))
      await serve(
        await openProject({
          home,
          bin,
          ...project,
          workspace,
          production: true,
        }),
      )
    } else {
      assert(
        input && expected && flags.includes('--pin'),
        'Expected start <project> <roles> --pin <file>',
      )
      await launch({
        home,
        bin,
        source: input,
        roles: expected,
        codex: flags.includes('--codex'),
        production: flags.includes('--production'),
        pinFile: flags.includes('--pin')
          ? flags[flags.indexOf('--pin') + 1]
          : undefined,
        testProject: flags[0] === '--test-project' ? flags[1] : undefined,
      })
    }
  } else {
    assert(['install', 'uninstall'].includes(op))
    mkdirSync(modules, { recursive: true })
    const scratch = join(modules, '.stage-' + randomUUID()),
      backup = scratch + '.old'
    if (existsSync(dest))
      assert(
        lstatSync(dest).isDirectory() &&
          read(join(dest, 'package.json')).name === name,
        'Unexpected install target',
      )
    try {
      if (op === 'install') {
        const { file, sha256: checksum } =
          !expected && ['current', 'previous'].includes(input)
            ? read(join(root, input + '.json'))
            : { file: input, sha256: expected }
        const bytes = readFileSync(resolve(file))
        assert.equal(digest(bytes), checksum, 'Unexpected archive digest')
        mkdirSync(scratch)
        execFileSync(
          'tar',
          ['-xzf', '-', '--strip-components=1', '-C', scratch],
          { input: bytes },
        )
        const pkg = read(join(scratch, 'package.json'))
        assert.equal(pkg.name, name)
        assert.equal(
          pkg.peerDependencies['@deepseek-ai/dsh-tools'],
          '0.3.0-rc.2',
        )
        for (const entry of [
          'front.py',
          'production.py',
          'launch.mjs',
          'executor.mjs',
          'client.js',
          ...Object.values(pkg.exports),
          ...pkg.dsh.bundle.patch,
        ]) {
          assert(realpathSync(join(scratch, entry)).startsWith(scratch + '/'))
          assert(lstatSync(join(scratch, entry)).isFile())
        }
        writeFileSync(
          join(scratch, '.release.json'),
          JSON.stringify({
            version: pkg.version,
            sha256: checksum,
            contents: contents(scratch),
          }),
          { flag: 'wx', mode: 0o600 },
        )
        layers.push(name)
        console.log('Installing', pkg.version)
      }
      profileDoc.dsh.profile.bundles = layers
      const next = path + '.' + randomUUID()
      writeFileSync(next, JSON.stringify(profileDoc, null, 2) + '\n', {
        flag: 'wx',
      })
      if (existsSync(dest)) renameSync(dest, backup)
      try {
        if (op === 'install') renameSync(scratch, dest)
        renameSync(next, path)
      } catch (error) {
        if (existsSync(dest)) renameSync(dest, scratch)
        if (existsSync(backup)) renameSync(backup, dest)
        throw error
      }
      rmSync(backup, { recursive: true, force: true })
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  }
} finally {
  lock.close()
}
