import { build } from 'vite'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export async function buildClient(plugin, name, entry, review) {
  const bundle = await build({
    configFile: false,
    define: { __REVIEW__: JSON.stringify(review) },
    logLevel: 'error',
    build: {
      write: false,
      minify: false,
      lib: {
        entry,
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
    'window.__ModuleLoader__.load({id:' +
      JSON.stringify(name) +
      ',factory:require=>{const module={exports:{}},exports=module.exports;' +
      js +
      '\nreturn module.exports},meta:()=>({})})',
  )
}
