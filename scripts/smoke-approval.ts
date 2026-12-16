import assert from 'node:assert/strict'
import { CodexAdapter } from '@dsh/codex-adapter/adapter'
let declined = false
const client = new CodexAdapter({
  cwd: process.cwd(),
  onRequest: async ({ method }) => {
    console.log(method)
    if (method !== 'item/commandExecution/requestApproval')
      throw new Error('Unexpected request')
    declined = true
    return { decision: 'decline' }
  },
})
try {
  await client.start()
  const { thread } = await client.request('thread/start', {
    model: await client.selectModel(process.env.DSH_MODEL),
    sandbox: 'read-only',
    approvalPolicy: 'untrusted',
    ephemeral: true,
  })
  let done = false,
    confirmed = false
  client.on('notification', (e) => {
    if (e.method === 'turn/completed' && e.params.threadId === thread.id)
      done = true
    if (
      e.method === 'item/completed' &&
      e.params.item.type === 'commandExecution'
    )
      confirmed = e.params.item.status === 'declined'
    if (e.method === 'error') console.log(e.params.error.message.slice(0, 160))
  })
  await client.request('turn/start', {
    threadId: thread.id,
    input: [
      {
        type: 'text',
        text_elements: [],
        text: 'DSH command approval smoke test: run exactly node -e "console.log(42)" once through shell. If declined do not retry. No other tools.',
      },
    ],
  })
  const end = Date.now() + 90000
  while (!done && Date.now() < end)
    await new Promise((resolve) => setTimeout(resolve, 100))
  assert(
    done && declined && confirmed,
    'Did not observe a complete command approval round trip',
  )
  console.log('Approval decline OK')
} finally {
  await client.stop()
}
