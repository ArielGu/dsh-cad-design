import { mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { buildClient } from '../../scripts/build-drawing-client.mjs'
import manifest from './package.json' with { type: 'json' }

const out = fileURLToPath(new URL('./dist/', import.meta.url))
await mkdir(out, { recursive: true })
await buildClient(
  out,
  manifest.name,
  fileURLToPath(new URL('./src/client/index.tsx', import.meta.url)),
  true,
)
