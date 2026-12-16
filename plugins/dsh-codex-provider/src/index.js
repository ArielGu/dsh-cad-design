// Lab only. No tools, no production workspaces, no arbitrary browser input.
import { PassThrough } from 'node:stream'
import { LlmAdapter } from '../../../tools/harness/llm.mjs'
import { createProvider, userInput } from './provider.mjs'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
export const inject = ['llm']
export function apply(ctx, config) {
  const { dir, model, effort, role, live } = config
  const provider = createProvider(join(dir, 'threads'))
  ctx.effect(() => () => provider.stop(), 'stop SDK provider')
  const log = (data) =>
    appendFileSync(join(dir, 'trace.jsonl'), JSON.stringify(data) + '\n')
  class Probe extends LlmAdapter {
    async listModels() {
      return [{ id: model, name: model, contextWindow: 128000 }]
    }
    async *stream(request) {
      const { sessionId, messages, signal } = request
      const system = messages
        .filter((m) => m.role === 'system')
        .flatMap((m) => m.content)
        .map((b) => b.text)
        .join('\n')
      const message = userInput(messages)
      const exact = system.includes(role.trim())
      log({
        exact,
        sessionId,
        tools: request.tools?.map((t) => t.name),
        roles: messages.map((m) => m.role),
        model: request.model,
      })
      if (
        !role.trim() ||
        request.tools?.length ||
        !exact ||
        !message.text ||
        request.model !== model ||
        !sessionId ||
        request.purpose
      )
        throw Error('Invalid test input')
      yield { type: 'block-start', blockType: 'text', index: 0 }
      let answer = 'ROLE_OK'
      if (live) {
        const chunks = new PassThrough({ objectMode: true })
        const abort = new AbortController()
        const done = provider.run({
          scope: { session: sessionId },
          profile: { model, effort, instructions: role },
          message,
          signal: signal
            ? AbortSignal.any([signal, abort.signal])
            : abort.signal,
          onThread: log,
          delta: (text) => chunks.write(text),
        })
        done.then(
          () => chunks.end(),
          (err) => chunks.destroy(err),
        )
        try {
          let streamed = false
          for await (const text of chunks) {
            streamed = true
            yield { type: 'text-delta', text, index: 0 }
          }
          answer = (await done).answer
          if (!streamed) yield { type: 'text-delta', text: answer, index: 0 }
        } finally {
          abort.abort()
          await done.catch(() => {})
        }
      } else yield { type: 'text-delta', text: answer, index: 0 }
      yield {
        type: 'block-end',
        block: { type: 'text', text: answer },
        index: 0,
      }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  ctx.llm.registerAdapter(['drawing-probe'], new Probe())
}
