import { build } from 'vite'
import { builtinModules } from 'node:module'
import { cp, mkdir, readFile, writeFile, readdir } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import meta from '../bundles/dsh-ai-design/package.json' with { type: 'json' }
import '../bundles/dsh-ai-design/build.mjs'
const base = resolve('bundles/dsh-ai-design')
const out = join(base, 'dist/package')
const entries = {
  'main-model': 'providers/main-model.ts',
  intake: 'project/intake.ts',
  index: 'index.ts',
  tools: 'tools/registry.ts',
  dispatch: 'agents/dispatch.ts',
  codex: 'providers/codex.ts',
  launch: 'runtime/application.ts',
  executor: 'executor/index.ts',
  workflow: 'workflow/ceiling.ts',
}
await build({
  configFile: false,
  logLevel: 'warn',
  ssr: { noExternal: true },
  build: {
    ssr: true,
    target: 'node24',
    outDir: out,
    emptyOutDir: true,
    minify: false,
    rollupOptions: {
      input: Object.fromEntries(
        Object.entries(entries).map(([k, v]) => [k, join(base, 'src', v)]),
      ),
      external: (id) =>
        id.startsWith('node:') ||
        builtinModules.includes(id) ||
        id === '@deepseek-ai/dsh-llm' ||
        id === '@deepseek-ai/dsh-tools',
      output: {
        format: 'es',
        entryFileNames: '[name].mjs',
        chunkFileNames: 'chunk-[hash].mjs',
      },
    },
  },
})
for (const name of ['cordis.patch.yml', 'presets', 'dist/client.js'])
  await cp(join(base, name), join(out, name.replace('dist/', '')), {
    recursive: true,
  })
for (const file of ['front.py', 'production.py']) {
  const source = join(base, 'src', file)
  const dest = join(out, file)
  await cp(source, dest)
  if (!(await readFile(source)).equals(await readFile(dest)))
    throw Error('Python entry changed: ' + file)
}
const { name, version, dsh } = meta
await writeFile(
  join(out, 'package.json'),
  JSON.stringify(
    {
      name,
      version,
      type: 'module',
      main: './index.mjs',
      exports: {
        '.': './index.mjs',
        './package.json': './package.json',
        './client': './client.js',
        './tools': './tools.mjs',
        './main-model': './main-model.mjs',
        './codex': './codex.mjs',
        './dispatch': './dispatch.mjs',
        './intake': './intake.mjs',
        './launch': './launch.mjs',
        './executor': './executor.mjs',
        './workflow': './workflow.mjs',
      },
      dsh,
      engines: { node: '24.x' },
      peerDependencies: {
        '@deepseek-ai/dsh-llm': '0.3.0-rc.2',
        '@deepseek-ai/dsh-tools': '0.3.0-rc.2',
      },
    },
    null,
    2,
  ),
)
for (const file of await readdir(out, { recursive: true })) {
  if (!/\.(?:js|mjs|json|yml|py)$/.test(file)) continue
  const text = await readFile(join(out, file), 'utf8')
  if (
    text.includes(process.cwd()) ||
    text.includes('workspace:*') ||
    /tests[\\/]acceptance|scripts[\\/]h[0-9]+[\\/]|configs[\\/]projects|docs[\\/]ai/.test(
      text,
    )
  )
    throw Error('Source reference ' + file)
}
if (process.argv.includes('--build-only')) {
  console.log('已构建 Bundle 到', out)
} else await publishArchive()

async function publishArchive() {
  await mkdir('releases', { recursive: true })
  const file = execFileSync(
    'npm',
    [
      'pack',
      '--ignore-scripts',
      '--silent',
      '--pack-destination',
      resolve(base, 'dist'),
    ],
    { cwd: out, encoding: 'utf8' },
  ).trim()
  const hash = createHash('sha256')
    .update(await readFile(join(base, 'dist', file)))
    .digest('hex')
  const archive = join('releases', file)
  const existing = await readFile(archive).catch((error) => {
    if (error.code !== 'ENOENT') throw error
  })
  if (existing && createHash('sha256').update(existing).digest('hex') !== hash)
    throw Error('已有同版本发行包且内容不同，请先更新 Bundle 版本')
  if (!existing)
    await writeFile(archive, await readFile(join(base, 'dist', file)), {
      flag: 'wx',
    })
  await writeFile(join('releases', file + '.sha256'), hash + '  ' + file + '\n')
  console.log(file, hash)
}
