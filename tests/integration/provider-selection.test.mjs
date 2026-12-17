import { test, expect, vi, afterEach } from 'vitest'
import { mkdtemp, realpath, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { openProject } from '../../bundles/dsh-ai-design/src/runtime/application.ts'

vi.mock('../../bundles/dsh-ai-design/src/agents/loader.ts', () => ({
  loadTeam: () => ({}),
}))
vi.mock('../../bundles/dsh-ai-design/src/project/snapshot.ts', () => ({
  stageProject: async (root) => ({
    config: { root },
    run: { block: {} },
    unchanged: () => true,
  }),
}))
afterEach(() => vi.unstubAllEnvs())
const pin = {
  task: 't',
  run: 'r',
  store: 's',
  drawing: 'd',
  pack: 'p',
  packVersion: '1',
  packHash: 'a'.repeat(64),
  version: 'b'.repeat(64),
}
test.each([undefined, 'codex', 'deepseek'])(
  'provider %s leaves all business permissions independent',
  async (provider) => {
    vi.stubEnv('DSH_MODEL_PROVIDER', undefined)
    vi.stubEnv('CODEX_HOME', '/test/account')
    const home = await realpath(
      await mkdtemp(join(tmpdir(), 'launch-contract-')),
    )
    const bin = join(home, 'probe.mjs')
    try {
      await writeFile(
        bin,
        `const {DSH_MAIN_CODEX_HOME:main,DSH_CODEX_HOME:review,DSH_DRAWING_PRODUCTION:write,DEEPSEEK_API_KEY:key}=process.env
 console.log(JSON.stringify({main,review,write,key}))`,
      )
      const config = {
        home,
        bin,
        pin,
        provider,
        source: home,
        apiKey: 'test',
        stdio: 'pipe',
        unlock: () => {},
      }
      for (const mode of [{}, { production: true }, { codex: true }]) {
        const app = await openProject({ ...config, ...mode })
        try {
          let raw = ''
          for await (const chunk of app.child.stdout) raw += chunk
          expect(JSON.parse(raw)).toEqual({
            ...(provider === 'deepseek'
              ? { key: 'test' }
              : { main: '/test/account' }),
            ...(mode.codex ? { review: '/test/account' } : {}),
            ...(mode.production ? { write: '1' } : {}),
          })
        } finally {
          await app.close()
        }
      }
      await expect(
        openProject({ ...config, provider: 'unknown' }),
      ).rejects.toThrow(/DSH_MODEL_PROVIDER/)
      await expect(
        openProject({ ...config, production: true, codex: true }),
      ).rejects.toThrow(/独立/)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  },
  20000,
)

test('a standalone profile cannot send its history through a different provider', async () => {
  const home = await mkdtemp(join(tmpdir(), 'drawing-provider-'))
  try {
    const options = {
      home,
      source: home,
      bin: join(home, 'empty.mjs'),
      pin,
      unlock: () => {},
      stdio: 'pipe',
    }
    await writeFile(options.bin, '')
    const app = await openProject({ ...options, provider: 'codex' })
    await app.close()
    await expect(
      openProject({ ...options, provider: 'deepseek' }),
    ).rejects.toThrow(/Profile/)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
