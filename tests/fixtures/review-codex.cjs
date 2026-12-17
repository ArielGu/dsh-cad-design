#!/usr/bin/env node
// A local stdio peer for the Web test. No account, external service or tools.
const { createInterface } = require('node:readline')
const { appendFileSync, readFileSync, existsSync } = require('node:fs')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const log = join(__dirname, 'calls')
const record = (row) => appendFileSync(log, row + '\n')
const attempt =
  (existsSync(join(__dirname, 'delegate')) ? 3 : 1) +
  (existsSync(log)
    ? readFileSync(log, 'utf8')
        .split('\n')
        .filter((s) => s === 'turn').length
    : 0)
const send = (frame) => console.log(JSON.stringify(frame))
const threadId = 'mock-thread-' + attempt,
  turnId = 'mock-turn-' + attempt
const emit = (method, params) =>
  send({ method, params: { threadId, turnId, ...params } })
createInterface({ input: process.stdin }).on('line', (line) => {
  const { method, id, params, result } = JSON.parse(line)
  if (id === 'approval') {
    assert.equal(result.decision, 'decline')
    record('declined')
    return
  }
  if (id === undefined) return
  if (method === 'account/read')
    return send({ id, result: { account: { type: 'chatgpt' } } })
  if (method === 'thread/start') {
    assert.equal(params.sandbox, 'read-only')
    assert.equal(params.approvalPolicy, 'never')
    assert.equal(params.config.features.shell_tool, false)
    return send({
      id,
      result: {
        thread: { id: threadId, cwd: params.cwd },
        sandbox: { type: 'readOnly', networkAccess: false },
        approvalPolicy: 'never',
        model: params.model,
        reasoningEffort: params.config.model_reasoning_effort,
      },
    })
  }
  if (method === 'turn/start') {
    const text = params.input[0].text
    assert(
      !text.includes('/Users/') &&
        !text.includes('.codex/') &&
        !text.includes('asset-store'),
    )
    const input = JSON.parse(text.split('\n').at(-1))
    assert.deepEqual(Object.keys(input).sort(), [
      'block',
      'completed',
      'inputs',
      'packVersion',
      'stage',
      'version',
    ])
    assert.deepEqual(Object.keys(input.inputs[0]).sort(), [
      'revision',
      'sha256',
      'slot',
    ])
    record('turn')
    send({ id, result: { turn: { id: turnId } } })
    emit('turn/started', { turn: { id: turnId } })
    if (attempt === 1) {
      emit('item/agentMessage/delta', { delta: '等待取消' })
      return
    }
    if (attempt === 2) {
      send({
        id: 'approval',
        method: 'item/fileChange/requestApproval',
        params: { threadId, turnId },
      })
      return
    }
    assert.equal(attempt, 3)
    const answer = '模拟结果：未通过'
    for (const delta of answer) emit('item/agentMessage/delta', { delta })
    emit('item/completed', {
      item: { id: 'a', type: 'agentMessage', text: answer },
    })
    emit('turn/completed', { turn: { id: turnId, status: 'completed' } })
    return
  }
  if (method === 'turn/interrupt') record('interrupt')
  send({ id, result: {} })
})
