import { expect, test } from 'vitest'
import { CodexAdapter } from '@dsh/codex-adapter/adapter'

const server = `
const send = frame => console.log(JSON.stringify(frame))
let waiting
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const {method,id,result,error,params} = JSON.parse(line)
  if(method === 'initialize') return send({id,result:{}})
  if(method === 'initialized') return
  if(method === 'model/list') {
    waiting=id
    send({id:'approval',method:'item/commandExecution/requestApproval',params:{}})
  } else if(id==='approval') {
    send({id:waiting,result:{data:[result?.decision ?? error.code]}})
  } else if(method==='account/read') {
    send({id,result:{account:null}})
  } else if(method==='thread/start') {
    process.exit(9)
  }
})
`
function makeClient(approve = false) {
  return new CodexAdapter({
    cwd: process.cwd(),
    command: process.execPath,
    args: ['-e', server],
    timeoutMs: 1000,
    onRequest: approve ? async () => ({ decision: 'accept' }) : undefined,
  })
}
test('routes concurrent responses and a reverse approval request', async () => {
  const client = makeClient(true)
  await client.start()
  try {
    const [models, account] = await Promise.all([
      client.request('model/list', {}),
      client.request('account/read', {}),
    ])
    expect(models.data).toEqual(['accept'])
    expect(account.account).toBeNull()
  } finally {
    await client.stop()
  }
})
test('never approves unhandled requests and rejects pending calls on exit', async () => {
  const client = makeClient()
  await client.start()
  try {
    expect((await client.request('model/list', {})).data).toEqual([-32603])
    await expect(client.request('thread/start', {})).rejects.toThrow(
      'Codex exited',
    )
  } finally {
    await client.stop()
  }
})
test('bounds RPC wait time', async () => {
  const client = makeClient()
  await client.start()
  try {
    await expect(
      client.request('account/rateLimits/read', undefined),
    ).rejects.toThrow('timed out')
  } finally {
    await client.stop()
  }
})
