export type Engine = 'codex' | 'harness'
export type Message = {
  id: string
  kind: 'user' | 'assistant' | 'tool' | 'error'
  text: string
  details?: string
  status?: string
}
export function engineOf(id: string): Engine {
  return id.startsWith('harness:') ? 'harness' : 'codex'
}
export type Chat = {
  engine?: Engine
  sourceRun?: { key: string; version: string }
  provider?: string
  id: string
  title: string
  updated: number
  messages?: Message[]
  turn?: string
  model?: string
  effort?: string
}
export type Question = {
  id: string
  question: string
  isSecret: boolean
  options: { label: string; description: string }[] | null
}
export type Pending = {
  turn?: string
  id: string
  thread: string
  title: string
  details: string
  questions?: Question[]
}
export type Snapshot = {
  analysis?: {
    model: string
    provider: string
    available: boolean
    error?: string
  }
  catalog?: import('./workflow').Catalog
  revision: number
  status: 'starting' | 'ready' | 'login' | 'error'
  error?: string
  account?: { email: string; plan: string; remaining?: number }
  models: { id: string; efforts: string[]; defaultEffort: string }[]
  chats: Chat[]
  pending: Pending[]
  more: boolean
}
