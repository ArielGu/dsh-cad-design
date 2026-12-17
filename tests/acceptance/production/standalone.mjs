// Only the test driver knows the checkout. The Web host imports its installed
// entry from the external profile and receives a local, simulated model key.
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { unpack } from '../kit.mjs'

export async function startStandalone({
  base,
  project,
  production,
  trace,
  prepare,
  testKey,
}) {
  assert(testKey && prepare)
  const root = join(base, 'standalone')
  await mkdir(root, { mode: 0o700 })
  await unpack(root)
  const env = {
    HOME: base,
    LANG: 'en_US.UTF-8',
    LC_ALL: 'C',
    PATH: process.env.PATH.split(':')
      .filter((p) => p.startsWith('/') && !p.startsWith(process.cwd()))
      .join(':'),
  }
  execFileSync(process.execPath, ['manage.mjs', 'install', 'current'], {
    cwd: root,
    env,
  })
  await prepare(join(root, 'home'))
  await writeFile(
    join(root, 'rehearsal.json'),
    JSON.stringify({ project, production, trace, testKey }),
    { mode: 0o600 },
  )
  const child = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import {openProject,serve} from './home/profiles/web/node_modules/dsh-ai-design/launch.mjs'
    import {resolve} from 'node:path'
    import {readFileSync} from 'node:fs'
    const {project,production,trace,testKey}=JSON.parse(readFileSync('rehearsal.json'))
    const app=await openProject({
      home:resolve('home'),bin:resolve('node_modules/@deepseek-ai/dsh/lib/bin.js'),
      ...project,production,trace,testKey,
      workspace:{name:'ai-drawing-1',pins:[project.pin]}
    })
    await serve(app)
  `,
    ],
    { cwd: root, env, stdio: 'pipe' },
  )
  const done = once(child, 'exit')
  let log = ''
  child.stdout.on('data', (chunk) => {
    log = (log + chunk).slice(-4096)
  })
  return {
    child,
    get key() {
      return log.match(/审阅码 (\w+)/)?.[1]
    },
    async close() {
      child.kill('SIGTERM')
      assert.equal((await done)[0], 0)
    },
  }
}

// The Run advances while the task and its owning session retain their IDs.
export async function checkPublishedBinding(base, project, session, version) {
  const digest = (text) => createHash('sha256').update(text).digest('hex')
  const id = digest(project.source)
  const { task, run } = project.pin
  const taskId = digest(JSON.stringify([id, task, run]))
  const binding = JSON.parse(
    await readFile(
      join(base, 'standalone/home/review', id, taskId + '.json'),
      'utf8',
    ),
  )
  assert.equal(binding.project, id)
  assert.equal(binding.session, session)
  assert.equal(binding.pin.task, task)
  assert.equal(binding.pin.run, run)
  assert.equal(binding.pin.version, version)
  assert.notEqual(version, project.pin.version)
  console.log('Final manifest persisted under original session and Run')
}
