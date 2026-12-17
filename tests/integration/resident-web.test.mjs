import { test, expect } from 'vitest'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, mkdir, rm, writeFile, chmod } from 'node:fs/promises'
import { residentConnection } from '../../scripts/open-web.mjs'

test('only reopens a live private DSH connection for the selected provider', async () => {
  const base = await mkdtemp(join(tmpdir(), 'resident-'))
  let requests = 0
  const server = createServer((req, res) => {
    requests++
    res.writeHead(req.url === '/?token=valid' ? 303 : 401, { location: './' })
    res.end()
  })
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const dir = join(base, 'application')
    const pkg = join(dir, 'home/profiles/web/node_modules/dsh-ai-design')
    await mkdir(pkg, { recursive: true })
    await writeFile(
      join(pkg, 'package.json'),
      JSON.stringify({ version: 'old' }),
    )
    const file = join(dir, 'connection.json')
    const record = {
      pid: process.pid,
      key: 'a'.repeat(48),
      url: 'http://127.0.0.1:' + server.address().port + '/?token=valid',
    }
    const save = (changes = {}) =>
      writeFile(file, JSON.stringify({ ...record, ...changes }), {
        mode: 0o600,
      })
    const read = () => residentConnection(base, 'codex')
    await save()
    expect(await read()).toEqual({ ...record, version: 'old' })
    expect(await residentConnection(base, 'deepseek')).toBeUndefined()
    await save({ pid: 0 })
    expect(await read()).toBeUndefined()
    await save({ url: 'http://example.org/?token=valid' })
    expect(await read()).toBeUndefined()
    await save({ url: record.url + 'expired' })
    expect(await read()).toBeUndefined()
    await save()
    await chmod(file, 0o644)
    expect(await read()).toBeUndefined()
    await chmod(file, 0o600)
    await writeFile(join(dir, 'home/drawing-provider'), 'deepseek')
    expect(await read()).toBeUndefined()
    expect(requests).toBe(2)
  } finally {
    server.close()
    await rm(base, { recursive: true, force: true })
  }
})
