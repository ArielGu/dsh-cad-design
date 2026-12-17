import { initProfile } from '@deepseek-ai/dsh-app-boot'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'
import { mkdir, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import bundle from '../../bundles/dsh-ai-design/package.json' with { type: 'json' }

// This home belongs only to the drawing application. Leave user overrides intact.
export async function configureDrawingProfile(home, enabled) {
  const dir = join(home, 'profiles/web')
  initProfile(dir, PROFILE_TEMPLATES.web.bundles)
  const path = join(dir, 'package.json')
  const profile = JSON.parse(await readFile(path, 'utf8'))
  const bundles = profile.dsh.profile.bundles.filter((id) => id !== bundle.name)
  if (enabled) {
    const target = fileURLToPath(
      new URL('../../bundles/dsh-ai-design', import.meta.url),
    )
    const modules = join(dir, 'node_modules')
    const link = join(modules, bundle.name)
    await mkdir(modules, { recursive: true })
    try {
      await symlink(target, link, 'dir')
    } catch (error) {
      if (
        error.code !== 'EEXIST' ||
        (await realpath(link)) !== (await realpath(target))
      )
        throw error
    }
    bundles.push(bundle.name)
  }
  profile.dsh.profile.bundles = bundles
  await writeFile(path, JSON.stringify(profile, null, 2) + '\n')
}
