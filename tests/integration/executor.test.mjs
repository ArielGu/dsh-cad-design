import { expect, test } from 'vitest'
import { readFile, rm, access } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { bindTestRun } from '../../bundles/dsh-ai-design/src/executor/index.ts'
import { project } from '../fixtures/drawing-project.mjs'
const subject = { role: 'project-orchestrator', session: 's' }
const generate = 'drawing_generate_candidate',
  validate = 'drawing_validate_candidate',
  apply = 'drawing_apply_approved_candidate'
async function fixture(behavior, fn) {
  const p = await project(behavior)
  try {
    const service = await bindTestRun(p.root, p.pin)
    await fn({
      ...p,
      service,
      panel: service.panel(subject),
      agent: service.agent(subject),
      args: { version: p.pin.version },
    })
  } finally {
    await rm(p.root, { recursive: true, force: true })
  }
}

test(
  'only one execution per run across panel, Agent, restart and independent confirmation',
  () =>
    fixture(
      'pass',
      async ({
        root,
        service,
        agent,
        panel,
        args,
        observe,
        pin,
        put,
        shared,
      }) => {
        await expect(
          bindTestRun(root, { ...pin, task: 'production' }),
        ).rejects.toThrow(/Test project/)
        await expect(
          service.agent({ ...subject, role: 'review' })(generate, args, '0'),
        ).rejects.toThrow(/Unauthorized/)
        await expect(
          agent(generate, { ...args, command: 'uv' }, '0'),
        ).rejects.toThrow(/Invalid/)
        const first = agent(generate, args, '1')
        await expect(panel(generate, args, '2')).rejects.toThrow(/busy/)
        const result = await first
        expect(result.status).toBe('completed')
        expect(await panel(generate, args, '2')).toEqual(result)
        const { candidate } = result
        const params = { ...args, candidate }
        await expect(agent(validate, params, '1')).rejects.toThrow(/conflict/)
        await expect(
          agent(validate, { ...args, candidate: 'stale' }, '3'),
        ).rejects.toThrow(/Stale/)
        await observe(candidate)
        expect((await panel(validate, params, '3')).status).toBe('completed')
        await expect(
          agent(apply, { ...params, approved: true }, '4'),
        ).rejects.toThrow(/Invalid/)
        await expect(agent(apply, params, '4')).rejects.toThrow(/Approval/)
        await service.approve('owner', candidate)
        await expect(service.approve('owner', candidate)).rejects.toThrow()
        const applied = await agent(apply, params, '4')
        expect(applied.status).toBe('completed')
        const restarted = await bindTestRun(root, pin)
        expect(await restarted.panel(subject)(apply, params, '5')).toEqual(
          applied,
        )
        expect((await restarted.history()).map((h) => h.origin)).toEqual([
          'agent',
          'panel',
          'agent',
        ])
        expect(
          (await readFile(join(root, 'calls'), 'utf8')).trim().split('\n'),
        ).toHaveLength(3)
        await put(shared.path, 'changed')
        await expect(agent(apply, params, '6')).rejects.toThrow()
        await put(shared.path, {})
        await put(
          (await service.history())[0].path.slice(root.length + 1),
          'changed',
        )
        await expect(agent(apply, params, '7')).rejects.toThrow(/hash/)
      },
    ),
  120000,
)

test.each([
  ['blocked', 'failed'],
  ['missing', 'unknown'],
])(
  '%s is terminal and never replayed',
  (behavior, status) =>
    fixture(behavior, async ({ service, agent, panel, args }) => {
      const result = await agent(generate, args, '1')
      expect(result.status).toBe(status)
      if (status === 'failed') expect(result.receipt).toMatch(/^[a-f0-9]{64}$/)
      expect(await panel(generate, args, '2')).toEqual(result)
      expect(await service.history()).toHaveLength(1)
    }),
  60000,
)

test(
  'failed validation cannot be approved',
  () =>
    fixture('fail-review', async ({ service, agent, args, observe }) => {
      const { candidate } = await agent(generate, args, '1')
      await observe(candidate)
      expect((await agent(validate, { ...args, candidate }, '2')).status).toBe(
        'failed',
      )
      await expect(service.approve('owner', candidate)).rejects.toThrow(
        /incomplete/,
      )
    }),
  60000,
)

test(
  'cancel a running Python process and refuse replay',
  () =>
    fixture('sleep', async ({ root, agent, panel, args }) => {
      const controller = new AbortController()
      const result = agent(generate, args, '1', controller.signal)
      for (let i = 0; i < 500; i++) {
        if (
          await access(join(root, 'calls')).then(
            () => true,
            () => false,
          )
        )
          break
        await sleep(30)
      }
      controller.abort()
      expect((await result).status).toBe('cancelled')
      expect((await panel(generate, args, '2')).status).toBe('cancelled')
    }),
  60000,
)

test(
  'host exit leaves an unknown result and blocks a second launch',
  () =>
    fixture('pass', async ({ root, pin, service, agent, args, put }) => {
      // Terminate the host at the first durable Python side effect. The CLI may
      // still finish, so neither its exit code nor the receipt can be assumed.
      const child = spawn(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
 import {bindTestRun} from './bundles/dsh-ai-design/src/executor/index.ts'
 import {existsSync} from 'node:fs'
 const root=process.argv[1]
 const service=await bindTestRun(root,JSON.parse(process.argv[2]))
 setInterval(()=>{if(existsSync(root+'/calls'))process.exit(23)},2)
 await service.agent(${JSON.stringify(subject)})('${generate}',${JSON.stringify(args)},'1')
 `,
          root,
          JSON.stringify(pin),
        ],
        { stdio: 'inherit' },
      )
      expect((await once(child, 'exit'))[0]).toBe(23)
      expect((await service.history())[0].status).toBe('unknown')
      expect((await agent(generate, args, '2')).status).toBe('unknown')
      expect(await readFile(join(root, 'calls'), 'utf8')).toBe(
        'run_ceiling_design\n',
      )
    }),
  60000,
)
