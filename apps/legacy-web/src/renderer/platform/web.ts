import type { DshClient } from '@dsh/shared/contracts/client'
async function request(path: string, body?: unknown) {
  const response = await fetch(
    '/api/' + path,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {},
  )
  const data = await response.json()
  if (!response.ok) throw Error(String(data))
  return data
}
export const webClient: DshClient = {
  artifactUrl: (project, id, download = false) =>
    '/api/' + project + '/files/' + id + (download ? '?download=1' : ''),
  projects: () => request('projects'),
  execute: (project, cmd) => request(project + '/action', cmd),
  subscribe: (project, receive, offline) => {
    const stream = new EventSource('/api/' + project + '/events')
    stream.onmessage = (e) => receive(JSON.parse(e.data))
    stream.onerror = offline
    return () => stream.close()
  },
}
