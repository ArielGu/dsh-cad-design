import { accountKey } from '../../scripts/audit/key.mjs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { stringify } from 'yaml'

export async function agentModel(
  tmp,
  live,
  delegate,
  sandbox = false,
  production = false,
) {
  if (live) {
    const key = await accountKey()
    return { env: { DEEPSEEK_API_KEY: key } }
  }
  let step = 0
  const results = []
  const waiting = Promise.withResolvers(),
    cancelled = Promise.withResolvers()
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const c of req) body += c
    const { messages, tools, model } = JSON.parse(body)
    const names = tools?.map((t) => t.function.name)
    const last = messages.filter((m) => m.role === 'tool').at(-1)
    if (names?.length) {
      if (!production && step === 4) {
        waiting.resolve()
        res.on('close', () => cancelled.resolve())
        return
      }
      results.push({ names, result: last?.content })
    }
    const rejected =
      production && step === 2 && last?.content?.includes('"rejected"')
    const name =
      !rejected &&
      names?.length &&
      (production
        ? [
            'drawing_get_run',
            'drawing_request_confirmation',
            'drawing_publish_approved',
            'drawing_get_run',
          ]
        : sandbox
          ? ['drawing_get_run', 'drawing_generate_candidate']
          : [
              'drawing_get_run',
              delegate ? 'drawing_request_review' : 'drawing_inspect_recovery',
              delegate ? 'drawing_request_review' : 'drawing_inspect_recovery',
            ])[step]
    let args = {}
    if (step === 1 || (delegate && step === 2)) {
      try {
        const { stage, version } = JSON.parse(results[1].result)
        args = sandbox || production ? { version } : { stage, version }
      } catch {}
    }
    if (step === 2 && production) {
      try {
        const { version, candidate, request } = JSON.parse(results[2].result)
        args = { version, candidate, request }
      } catch {}
    } else if (step === 2 && !delegate)
      args = { stage: 'design_target_ceiling', version: 'expired' }
    const delta = name
      ? {
          tool_calls: [
            {
              index: 0,
              id: 'call_' + step,
              type: 'function',
              function: { name, arguments: JSON.stringify(args) },
            },
          ],
        }
      : { content: names?.length ? 'DRAWING_TEST_DONE' : 'title' }
    if (names?.length) step++
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    for (const [d, finish_reason] of [
      [{ role: 'assistant', ...delta }, null],
      [{}, name ? 'tool_calls' : 'stop'],
    ]) {
      res.write(
        'data: ' +
          JSON.stringify({
            id: 'test-' + step,
            object: 'chat.completion.chunk',
            created: Math.floor(Date.now() / 1000),
            model,
            choices: [{ index: 0, delta: d, finish_reason }],
          }) +
          '\n\n',
      )
    }
    res.end('data: [DONE]\n\n')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const profile = join(tmp, 'bundle-home/profiles/web')
  await mkdir(profile, { recursive: true })
  const provider = 'drawing-test',
    model = 'drawing-test-model'
  await writeFile(
    join(profile, 'cordis.patch.yml'),
    stringify([
      { id: 'agent-default-model', config: { provider, model } },
      {
        id: 'llm-pi-ai',
        config: {
          providers: {
            [provider]: {
              apiKeyEnv: 'DRAWING_TEST_KEY',
              api: 'openai-completions',
              baseURL: 'http://127.0.0.1:' + server.address().port + '/v1',
              models: [
                { id: model, name: 'DrawingTest', contextWindow: 128000 },
              ],
            },
          },
        },
      },
    ]),
  )
  return {
    env: { DRAWING_TEST_KEY: 'test' },
    results,
    waiting: waiting.promise,
    cancelled: cancelled.promise,
    close() {
      server.closeAllConnections()
      server.close()
    },
  }
}

async function send(page, text) {
  const editor = page.locator('[contenteditable=true]:visible').first()
  await editor.fill(text)
  await editor.press('Enter')
}
export async function askDrawing(page, live, model, delegate) {
  const previous = live ? 0 : await page.getByText(/DRAWING_TEST_DONE/).count()
  await send(
    page,
    delegate
      ? '请用 Codex 独立复核当前阻塞，判断能否进入方案校核。'
      : '探十里店天花为什么阻塞，下一步需要什么条件？',
  )
  try {
    await page
      .getByText(
        live
          ? /stage_validator|Insufficient Balance|余额不足|额度已用尽|QUOTA/i
          : /DRAWING_TEST_DONE/,
      )
      .nth(previous)
      .waitFor({ timeout: delegate ? 190000 : live ? 90000 : 45000 })
    await page
      .getByRole('button', { name: '停止生成', exact: true })
      .waitFor({ state: 'hidden', timeout: 90000 })
  } finally {
    console.log(
      'answer',
      (await page.locator('body').innerText())
        .split('设计审阅')[0]
        .slice(-1100)
        .replace(/sk-[\w-]+/g, '***'),
    )
  }
  if (live) {
    const answer = (await page.locator('body').innerText()).split('设计审阅')[0]
    if (/Insufficient Balance|余额不足|额度已用尽|QUOTA/i.test(answer))
      throw Error('DeepSeek API 余额不足')
    assert.match(answer, /stage_validator/)
    assert.match(answer, /pending/i)
    assert.match(answer, /TARGET_CEILING_LAYOUT_VALIDATION_BLOCKED/)
    assert.match(
      answer,
      /不.{0,10}重试|禁止.{0,8}重试|retry_ready.{0,10}false/i,
    )
    return
  }
  const results = model.results
  assert.equal(results.length, 4)
  if (delegate) {
    assert.deepEqual(results[0].names.sort(), [
      'drawing_get_run',
      'drawing_inspect_recovery',
      'drawing_request_review',
    ])
    assert.equal(JSON.parse(results[1].result).stage, 'design_target_ceiling')
    const first = JSON.parse(results[2].result)
    assert.equal(first.status, 'completed')
    assert(first.opinion && first.threadId && first.turnId && !first.reused)
    assert.deepEqual(JSON.parse(results[3].result), { ...first, reused: true })
    return first
  }
  assert.deepEqual(results[0].names.sort(), [
    'drawing_get_run',
    'drawing_inspect_recovery',
  ])
  const run = JSON.parse(results[1].result)
  const recovery = JSON.parse(results[2].result)
  assert.equal(run.position, 3)
  assert.equal(run.status, 'pending')
  assert.equal(run.block, 'TARGET_CEILING_LAYOUT_VALIDATION_BLOCKED')
  assert.equal(recovery.version, run.version)
  assert.equal(
    recovery.findings.reduce((sum, f) => sum + f.count, 0),
    9,
  )
  assert.equal(recovery.retry_ready, false)
  assert.equal(recovery.retry_safe, false)
  assert.equal(recovery.repair_validation_kind, 'stage_validator')
  console.log('rejection', results[3].result)
  assert.match(results[3].result, /过期/)
  await send(page, '停止测试')
  await bounded(model.waiting)
  const stop = page.getByRole('button', { name: '停止生成', exact: true })
  await stop.click({ timeout: 10000 })
  await stop.waitFor({ state: 'hidden', timeout: 15000 })
  await bounded(model.cancelled)
  console.log('Stream cancelled')
}

async function bounded(promise) {
  let timer
  try {
    await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Mock stream timeout')), 15000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
