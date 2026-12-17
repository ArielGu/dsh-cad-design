#!/usr/bin/env node
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const { appendFileSync, existsSync } = require('node:fs')
const { join } = require('node:path')
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  let result = {}
  if (method === 'account/read') result = { account: { type: 'chatgpt' } }
  if (method === 'model/list')
    result = {
      data: [
        { isDefault: true, model: 'offline', defaultReasoningEffort: 'high' },
      ],
    }
  if (method === 'thread/start')
    result = {
      thread: { id: 'local', cwd: params.cwd },
      sandbox: { type: 'readOnly', networkAccess: false },
      model: params.model,
      reasoningEffort: 'high',
      approvalPolicy: 'never',
    }
  if (method === 'turn/start' && existsSync(join(__dirname, 'read-only'))) {
    const { history, availableTools } = JSON.parse(
      params.input[0].text.split('\n')[0],
    )
    const read =
      availableTools.includes('drawing_get_run') &&
      !history.some((m) => m.role === 'tool')
    const text = JSON.stringify({
      tool: read ? 'drawing_get_run' : 'answer',
      arguments: '{}',
      text: read ? '' : '读取完成',
    })
    const turn = { id: 'query', status: 'completed' }
    console.log(JSON.stringify({ id, result: { turn } }))
    const emit = (method, extra) =>
      console.log(
        JSON.stringify({
          method,
          params: { threadId: 'local', turnId: turn.id, ...extra },
        }),
      )
    emit('turn/started', { turn })
    emit('item/completed', {
      item: { id: 'reply', type: 'agentMessage', text },
    })
    emit('turn/completed', { turn })
    return
  }
  if (method === 'turn/start') {
    const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},10000)'], {
      stdio: 'ignore',
    })
    appendFileSync(
      join(__dirname, 'calls'),
      JSON.stringify([process.pid, child.pid]) + '\n',
    )
    result = { turn: { id: 'waiting' } }
  }
  console.log(JSON.stringify({ id, result }))
})
