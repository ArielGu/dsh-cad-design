import { build } from 'vite'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Keep the review server in the workspace so Node resolves its business package.
export async function bootstrap(home, review, codex) {
  if (codex) {
    for (const [name, source] of [
      ['dsh-codex-provider', 'dsh-design-bridge-probe/provider'],
      ['dsh-drawing-agents', 'dsh-drawing-agents/dispatch'],
    ]) {
      const root = join(home, 'profiles/web/node_modules', name)
      mkdirSync(root, { recursive: true })
      writeFileSync(
        join(root, 'package.json'),
        JSON.stringify({ name, type: 'module', main: './index.js' }),
      )
      writeFileSync(
        join(root, 'index.js'),
        'export * from ' + JSON.stringify(import.meta.resolve(source)),
      )
    }
  }
  const plugin = join(home, 'profiles/web/node_modules/dsh-design-pilot')
  mkdirSync(plugin, { recursive: true })
  const { name, type, dsh } = JSON.parse(
    readFileSync(
      new URL(import.meta.resolve('dsh-design-pilot/package.json')),
      'utf8',
    ),
  )
  writeFileSync(
    join(plugin, 'package.json'),
    JSON.stringify({
      name,
      type,
      dsh,
      main: './index.js',
      exports: {
        '.': './index.js',
        './client': './client.js',
        './package.json': './package.json',
      },
    }),
  )
  if (review) {
    const entry = import.meta.resolve('dsh-design-pilot/review')
    writeFileSync(
      join(plugin, 'index.js'),
      'export * from ' + JSON.stringify(entry),
    )
  } else
    copyFileSync(
      new URL(import.meta.resolve('dsh-design-pilot')),
      join(plugin, 'index.js'),
    )
  const bundle = await build({
    configFile: false,
    define: { __REVIEW__: JSON.stringify(review) },
    logLevel: 'error',
    build: {
      write: false,
      minify: false,
      lib: {
        entry: fileURLToPath(import.meta.resolve('dsh-design-pilot/client')),
        formats: ['cjs'],
      },
      rollupOptions: { external: ['react', 'react/jsx-runtime'] },
    },
  })
  const output = (Array.isArray(bundle) ? bundle[0] : bundle).output
  const css = output.find((f) => f.fileName.endsWith('.css')).source
  const js = output
    .find((f) => f.type === 'chunk')
    .code.replaceAll('__PANEL_CSS__', () => JSON.stringify(css))

  writeFileSync(
    join(plugin, 'client.js'),
    'window.__ModuleLoader__.load({id:"dsh-design-pilot",factory:require=>{const module={exports:{}},exports=module.exports;' +
      js +
      '\nreturn module.exports},meta:()=>({})})',
  )
}
