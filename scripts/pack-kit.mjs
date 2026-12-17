import { gzipSync } from 'node:zlib'
import { build } from 'vite'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFile,
  chmod,
  readdir,
  utimes,
  rename,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import current from '../deployment/current.json' with { type: 'json' }
import previous from '../deployment/previous.json' with { type: 'json' }
import meta from '../bundles/dsh-ai-design/package.json' with { type: 'json' }

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const name = meta.name + '-' + meta.version
assert.equal(current.file, name + '.tgz')
assert.notEqual(current.file, previous.file)
const out = resolve('releases/kit')
await mkdir(out, { recursive: true })
const stage = await mkdtemp(join(out, '.stage-'))
try {
  for (const release of [current, previous]) {
    assert(/^dsh-ai-design-[\d.]+(?:-rc\.\d+)?\.tgz$/.test(release.file))
    const bytes = await readFile(join('releases', release.file))
    assert.equal(
      sha(bytes),
      release.sha256,
      'Archive digest mismatch: ' + release.file,
    )
    await writeFile(join(stage, release.file), bytes)
  }
  for (const file of [
    'package.json',
    'package-lock.json',
    'current.json',
    'previous.json',
    'README.md',
  ])
    await copyFile(join('deployment', file), join(stage, file))
  await build({
    configFile: false,
    logLevel: 'error',
    ssr: { noExternal: true },
    build: {
      ssr: true,
      target: 'node24',
      outDir: stage,
      emptyOutDir: false,
      minify: false,
      rollupOptions: {
        input: resolve('deployment/manage.mjs'),
        output: { format: 'es', entryFileNames: 'manage.mjs' },
      },
    },
  })
  const file = name + '-install.tar.gz'
  const archive = join(out, file)
  // Normalize file order, modes, ownership and timestamps for repeatable kits.
  const files = (await readdir(stage)).sort()
  for (const item of files) {
    await chmod(join(stage, item), 0o644)
    await utimes(join(stage, item), 0, 0)
  }
  const owner =
    process.platform === 'darwin'
      ? ['--uid', '0', '--gid', '0', '--uname', 'root', '--gname', 'root']
      : ['--owner=0', '--group=0']
  const tar = execFileSync(
    'tar',
    ['--format=ustar', ...owner, '-cf', '-', '-C', stage, ...files],
    {
      env: { ...process.env, COPYFILE_DISABLE: '1', LC_ALL: 'C' },
      maxBuffer: 64 * 1024 * 1024,
    },
  )
  await writeFile(join(stage, file), gzipSync(tar))
  await rename(join(stage, file), archive)
  const checksum = sha(await readFile(archive))
  await writeFile(archive + '.sha256', checksum + '  ' + file + '\n')
  for (const item of [
    'manage.mjs',
    'package.json',
    'package-lock.json',
    'README.md',
    'previous.json',
    'current.json',
  ])
    await copyFile(join(stage, item), join('releases', item))
  console.log(file, checksum)
} finally {
  await rm(stage, { recursive: true, force: true })
}
