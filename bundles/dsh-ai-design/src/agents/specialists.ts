import {
  coordinator,
  personaSchema,
  specialistLabels,
  teamSchema,
} from '../types/agent.ts'
import { names, presets } from './presets.ts'

export function specialists(input: unknown) {
  const team = teamSchema.safeParse(input)
  if (!team.success) throw Error('Invalid drawing team')
  const { roles } = team.data
  if (
    roles.length !== names.length ||
    names.some((id, i) => roles[i]?.name !== id)
  )
    throw Error('Invalid drawing team')
  const generated: { config: unknown }[] = presets(
    roles
      .filter((r) => r.name !== coordinator)
      .map((r) => ({
        name: r.name,
        developer_instructions:
          '当前为只读咨询，仅根据本次提供的材料分析。工具、写入、正式验收和阶段推进均未授权。以下为角色职责，缺少条件时说明限制。\n' +
          r.instructions,
      })),
  )
  return generated.map((item) => {
    const config = personaSchema.parse(item.config)
    return { ...config, name: specialistLabels[config.id] }
  })
}
