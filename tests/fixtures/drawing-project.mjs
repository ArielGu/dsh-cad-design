import { mkdir, mkdtemp, writeFile, readFile, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'

export async function project(behavior = 'pass') {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'drawing-test-')))
  const pin = {
    task: 'drawing-sandbox',
    store: 'demo',
    run: 'r001',
    drawing: 'ceiling_layout',
    pack: 'ceiling_layout_pack',
    packVersion: 'test',
  }
  const stage = 'design_target_ceiling',
    task = '.codex/tasks/' + pin.task,
    dir = task + '/runs/' + pin.run,
    base = 'domain_skill_packs/' + pin.pack + '/'
  async function put(path, value) {
    const bytes = typeof value === 'string' ? value : JSON.stringify(value)
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), bytes)
    return { path, sha256: createHash('sha256').update(bytes).digest('hex') }
  }
  await put('uv.toml', 'cache-dir=".uv-cache"\n')
  await put(
    'pyproject.toml',
    '[project]\nname="drawing"\nversion="0.0.1"\nrequires-python=">=3.9"\n',
  )
  execFileSync('uv', ['venv', '--no-project', '--offline', '--quiet'], {
    cwd: root,
  })
  await put('behavior', behavior)
  const cli = await readFile(new URL('drawing-cli.py', import.meta.url), 'utf8')
  await put(
    'core_skills/orchestrate-project-task/scripts/orchestrate_project_task.py',
    '',
  )
  const entrypoint = 'scripts/run_ceiling_design.py'
  await put(base + entrypoint, cli)
  const skill_bindings = {},
    command_registry = {},
    domain_skills = []
  for (const [name, key, command] of [
    ['design-target-ceiling', 'target_design'],
    [
      'review-target-ceiling-design',
      'target_design_review',
      'target_ceiling_design_review',
    ],
    [
      'apply-target-ceiling-layout',
      'target_ceiling_application',
      'target_ceiling_application',
    ],
  ]) {
    const skill = 'skills/' + name + '/SKILL.md'
    await put(base + skill, name)
    domain_skills.push({ name, skill })
    skill_bindings[key] = skill
    if (command) {
      const implementation =
        'skills/' + name + '/scripts/' + name.replaceAll('-', '_') + '.py'
      await put(base + implementation, cli)
      command_registry[command] = { implementation, owner_skill: name }
    }
  }
  const style = await put('knowledge_base/style.json', {})
  const slot = 'ceiling-analysis-bundle'
  pin.packHash = (
    await put(base + 'manifest.yaml', {
      name: pin.pack,
      drawing_type: pin.drawing,
      version: pin.packVersion,
      agent_execution: { stage_operators: { [stage]: 'coordinator' } },
      production_safety: { entrypoint },
      domain_skills,
      skill_bindings,
      command_registry,
      fixed_knowledge: {
        ceiling_drawing_style: {
          ...style,
          path: '../../' + style.path,
          status: 'accepted',
        },
      },
      stage_contracts: { [stage]: { required_inputs: [{ slot }] } },
    })
  ).sha256
  const run = {
    run_id: pin.run,
    drawing_type: pin.drawing,
    status: 'active',
    domain_skill_pack: pin.pack,
    domain_skill_pack_manifest_sha256: pin.packHash,
    domain_skill_pack_version: pin.packVersion,
  }
  const identity = { task_id: pin.task, store_id: pin.store }
  await put(task + '/task.yaml', {
    task: identity,
    stores: { demo: { runs: [run] } },
  })
  const shared = await put(task + '/shared/demo/analysis.v002.json', {})
  const handoff = await put(dir + '/handoffs/analysis.json', {
    stage: 'analysis',
    run_id: pin.run,
    status: 'completed',
    outputs: [shared],
  })
  pin.version = (
    await put(dir + '/manifest.yaml', {
      task: identity,
      run,
      inputs: [
        {
          ...(await put(dir + '/artifacts/base.dxf', 'base')),
          role: 'target-floor-plan-source',
        },
      ],
      accepted_artifacts: { [slot]: shared },
      stages: [
        {
          id: 'analysis',
          status: 'completed',
          handoff: handoff.path,
          handoff_sha256: handoff.sha256,
          required_outputs: [{ slot }],
        },
        { id: stage, status: 'pending' },
      ],
    })
  ).sha256
  return {
    root,
    pin,
    dir,
    put,
    shared,
    observe: (candidate) =>
      put(dir + '/artifacts/sandbox/observation.json', {
        schema: 'target-ceiling-design-visual-review/v3',
        status: 'completed',
        design_package_sha256: candidate,
      }),
  }
}
