import type { ThreadItem } from '@dsh/codex-adapter/protocol/v2/ThreadItem'
import type { Chat, Message } from '@dsh/shared/types/workspace'
export function upsert(chat: Chat, item: Message) {
  const messages = (chat.messages ??= [])
  const old = messages.find((m) => m.id === item.id)
  if (old) Object.assign(old, item)
  else messages.push(item)
}
export function addItem(chat: Chat, i: ThreadItem) {
  const tool = (text: string, details?: string) =>
    upsert(chat, {
      id: i.id,
      kind: 'tool',
      text,
      details,
      status: 'status' in i ? i.status : undefined,
    })
  switch (i.type) {
    case 'userMessage':
      return upsert(chat, {
        id: i.id,
        kind: 'user',
        text: i.content
          .map((c) => (c.type === 'text' ? c.text : '[' + c.type + ']'))
          .join('\n'),
      })
    case 'agentMessage':
      return upsert(chat, { id: i.id, kind: 'assistant', text: i.text })
    case 'commandExecution':
      return tool(i.command, i.aggregatedOutput?.slice(-12000))
    case 'fileChange':
      return tool(
        '文件变更',
        i.changes
          .map((c) => c.path + '\n' + c.diff)
          .join('\n')
          .slice(0, 18000),
      )
    case 'collabAgentToolCall':
      return tool('Agent · ' + i.tool, i.receiverThreadIds.join('\n'))
    case 'subAgentActivity':
      return tool('Agent · ' + i.agentPath, i.kind)
    case 'mcpToolCall':
    case 'dynamicToolCall':
      return tool(i.tool)
    case 'webSearch':
      return tool('搜索 · ' + i.query)
  }
}
