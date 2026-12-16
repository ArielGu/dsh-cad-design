import {
  readFileSync,
  mkdirSync,
  mkdtempSync,
  symlinkSync,
  realpathSync,
  writeFileSync,
  rmSync,
} from 'node:fs'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { loadProfiles, names, presets } from 'dsh-drawing-agents'
import { stringify } from 'yaml'
import { DeepSeekHarness } from '../tools/harness/node_modules/@deepseek-ai/dsh-sdk-client/lib/index.js'
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-agent-probe-')))

const work = join(dir, 'work'),
  home = join(dir, 'home'),
  modules = join(home, 'profiles/sdk-preset/node_modules')
mkdirSync(work)
mkdirSync(modules, { recursive: true })
symlinkSync(
  resolve('plugins/dsh-codex-provider'),
  join(modules, 'dsh-design-bridge-probe'),
)
const profiles = loadProfiles('../store-drawing-agent-project')
const live = process.argv.includes('--live')
const nonce = randomUUID()
const sessionId = 'session-' + randomUUID().replaceAll('-', '')
async function check(p, index) {
  const role = p.developer_instructions,
    model = p.model.replace(/^openai\./, ''),
    effort = p.model_reasoning_effort
  const patch = join(dir, p.name + '.yml')
  writeFileSync(
    patch,
    stringify([
      { id: 'agent-preset-registry', config: { default: p.name } },
      {
        insert: [
          {
            id: 'probe',
            name: 'dsh-design-bridge-probe',
            config: { dir, model, role, effort, live },
          },
          ...presets(profiles),
        ],
      },
    ]),
  )
  const h = new DeepSeekHarness({
    profile: 'sdk-preset',
    dshHome: home,
    cwd: work,
    processCwd: work,
    patches: [patch],
    provider: 'drawing-probe',
    model,
    initializeTimeoutMs: 45000,
  })
  try {
    const session =
      live && index
        ? await h.resumeSession(sessionId)
        : h.session(live ? sessionId : undefined)
    const prompt = !live
      ? 'Return ROLE_OK'
      : !index
        ? '仅做只读角色联调，不调用工具，无正式绘图任务。记住 ' +
          nonce +
          '。模拟审查，天花候选缺少输入 revision 的校验，能否 PASS、谁能修改 manifest？只回复 FAIL 和你是否有权修改 manifest。'
        : '只回复上一轮要求记住的完整校验码，不用工具。'
    const r = await session.run(prompt)
    console.log(p.name, r.finishReason, r.finalResponse?.slice(0, 180))
    assert.equal(r.finishReason, 'completed')
    assert(
      live
        ? index
          ? r.finalResponse.includes(nonce)
          : /FAIL/.test(r.finalResponse) &&
            /无权|不能|不可|没有权限/.test(r.finalResponse)
        : r.finalResponse === 'ROLE_OK',
    )
  } finally {
    await h.close()
  }
}
try {
  for (const [i, p] of (live ? [profiles[0], profiles[0]] : profiles).entries())
    await check(p, i)
  const traces = readFileSync(join(dir, 'trace.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  const requests = traces.filter((t) => t.exact)
  assert.equal(requests.length, live ? 2 : names.length)
  assert.equal(
    new Set(requests.map((t) => t.sessionId)).size,
    live ? 1 : names.length,
  )
  if (live) {
    const threads = traces.filter((t) => t.id)
    assert.deepEqual(
      threads.map((t) => t.resumed),
      [false, true],
    )
    assert.equal(threads[0].id, threads[1].id)
    console.log('Codex thread resumed', threads[0].model, threads[0].effort)
  }
} finally {
  rmSync(dir, { recursive: true, force: true })
}
