import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import current from '../../deployment/current.json' with { type: 'json' }

// Preserve the npm cache when the test replaces HOME for the isolated host.
const cache = process.env.npm_config_cache ?? join(process.env.HOME, '.npm')
export async function unpack(root) {
  assert(!(await realpath(root)).startsWith(process.cwd() + '/'))
  const file = resolve(
    'releases/kit',
    current.file.replace(/\.tgz$/, '-install.tar.gz'),
  )
  const bytes = await readFile(file)
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    (await readFile(file + '.sha256', 'utf8')).slice(0, 64),
  )
  execFileSync('tar', ['-xzf', '-', '-C', root], {
    input: bytes,
    env: { ...process.env, LC_ALL: 'C' },
  })
  execFileSync(
    'npm',
    ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline'],
    {
      cwd: root,
      stdio: 'pipe',
      env: { ...process.env, npm_config_cache: cache },
    },
  )
  for (const file of ['manage.mjs', 'node_modules/@deepseek-ai/dsh/lib/bin.js'])
    assert((await realpath(join(root, file))).startsWith(root + '/'))
}
