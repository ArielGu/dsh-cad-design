// Runs in a separate macOS sandbox. No project path or Codex credentials.
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { existsSync, readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
const send = (m) => process.send(m)
const questions = new Map()
process.once('message', async (config) => {
  const { sdk, root, provider, model, sessionId, resume, text } = config
  let harness
  try {
    const { DeepSeekHarness } = await import(
      pathToFileURL(join(sdk, '@deepseek-ai/dsh-sdk-client/lib/index.js')).href
    )
    const env = { ...process.env }
    const key = join(root, 'api-key')
    if (existsSync(key)) env.DEEPSEEK_API_KEY = readFileSync(key, 'utf8').trim()
    const patch = join(root, 'route.yml')
    harness = new DeepSeekHarness({
      profile: 'sdk',
      dshHome: join(root, 'home'),
      processCwd: process.cwd(),
      cwd: process.cwd(),
      env,
      provider,
      model,
      patches: existsSync(patch) ? [patch] : [],
      initializeTimeoutMs: 60000,
      approvalRequests: true,
      onUserQuestion: ({ questions: list, sessionId: target }, { signal }) => {
        if (target !== sessionId || signal.aborted) return { cancelled: true }
        return new Promise((resolve) => {
          const id = randomUUID()
          const cancel = () => {
            questions.delete(id)
            send({ type: 'cancel', id })
            resolve({ cancelled: true })
          }
          signal.addEventListener('abort', cancel, { once: true })
          questions.set(id, (answers) => {
            signal.removeEventListener('abort', cancel)
            resolve(
              !answers
                ? { cancelled: true }
                : {
                    answers: list.map((q) => {
                      const value = answers[q.id] ?? ''
                      const match = q.options?.find((o) => o.label === value)
                      return match
                        ? { id: q.id, selected: [match.id ?? match.label] }
                        : { id: q.id, selected: [], custom: value }
                    }),
                  },
            )
          })
          send({
            type: 'ask',
            id,
            questions: list.map((q) => ({
              id: q.id,
              question: q.question ?? q.prompt ?? q.id,
              isSecret: false,
              options:
                q.options?.map((o) => ({
                  label: o.label,
                  description: o.description ?? '',
                })) ?? null,
            })),
          })
        })
      },
    })
    process.on('message', ({ id, answers }) => {
      questions.get(id)?.(answers)
      questions.delete(id)
    })
    harness.client.start()
    harness.client.onRequest(async (method) => {
      if (method === 'approval/request') return { outcome: 'rejected' }
      throw Error('Unsupported request')
    })
    await harness.start()
    let answer = ''
    if (sessionId) {
      const session = resume
        ? await harness.resumeSession(sessionId)
        : harness.session(sessionId)
      if (session.id !== sessionId) throw Error('Session mismatch')
      const result = await session.run(
        '请仅分析下列用户材料，直接给出建议，不执行任何修改。\n' + text,
        {
          onNotification: (n) => {
            if (
              n.params.sessionId === sessionId &&
              n.method === 'session.event' &&
              n.params.event.type === 'step/start'
            )
              send({ type: 'progress', text: '正在分析所选材料…' })
          },
        },
      )
      if (
        result.sessionId !== sessionId ||
        !result.finalResponse ||
        ['error', 'aborted'].includes(result.finishReason)
      )
        throw Error('No result')
      answer = result.finalResponse
    }
    await harness.close()
    send({ type: 'result', text: answer })
  } catch (error) {
    console.error(error)
    await harness?.close().catch(() => {})
    send({ type: 'error' })
  } finally {
    process.disconnect()
  }
})
