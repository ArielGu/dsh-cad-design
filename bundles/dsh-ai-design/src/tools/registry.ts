import { appendFile } from 'node:fs/promises'
import {
  defineTool,
  type ParameterSchemaSpec,
  type ToolDefinition,
} from '../../../../tools/harness/tools.mjs'

import { parameters, toolArguments } from './arguments.ts'
import type { DrawingTool, DrawingReader } from '../types/drawing.ts'
import { z } from 'zod'
type Host = {
  tools: { register(tool: ToolDefinition): void }
  agents: { get(id: string): unknown }
  drawingReader: DrawingReader
}
type Definition = [DrawingTool, string, ParameterSchemaSpec]
export const inject = ['tools', 'drawingReader', 'agents']
export function apply(ctx: Host) {
  const str = { type: 'string', required: true } as const
  const bool = { type: 'boolean', required: true } as const
  const summary = {
    store: str,
    run: str,
    packVersion: str,
    version: str,
    stage: str,
    position: { type: 'integer', required: true },
    status: str,
    block: str,
  } as const
  const definitions: Definition[] = [
    [
      'drawing_get_run',
      '读取已绑定绘图任务的当前阶段和清单版本。block 为空表示无阻塞，全部完成时返回最后阶段。',
      summary,
    ],
    [
      'drawing_inspect_recovery',
      '只读核验失败回执和恢复条件，使用 drawing_get_run 返回的完整阶段 ID 和版本。',
      {
        ...summary,
        receipt: str,
        findings: {
          type: 'array',
          required: true,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              code: str,
              count: { type: 'integer', required: true },
            },
          },
        },
        retry_safe: bool,
        retry_ready: bool,
        repair_validation_kind: str,
        repair_validation_confirmed: bool,
      },
    ],
  ]
  if (process.env.DSH_DRAWING_PRODUCTION === '1') {
    definitions.push(
      [
        'drawing_extract_cad',
        '仅当用户要求从原始 CAD 开始绘图且处于 prepare_target_ceiling 时，按清单复用或提取 CAD，并取得图层摘要。',
        { stage: str, status: str, version: str, layers: str },
      ],
      [
        'drawing_prepare_ceiling',
        '使用刚返回的图层摘要选择实际存在的墙、柱、门、设备和家具候选、标注文字图层，执行天花输入准备。perimeter 填明确表示门店租赁或柜位轮廓且只有一条多段线的图层原名，否则填空字符串。所有数组必须提供，不存在的柱、门使用空数组。',
        { stage: str, status: str, version: str },
      ],
      [
        'drawing_advance_ceiling',
        '仅在 analyze_target_ceiling 待执行时委派独立 Codex 视觉分析并提交草稿预检。仅调用一次。预检不代表阶段已完成，返回后报告状态并停止。',
        { stage: str, status: str, version: str },
      ],
      [
        'drawing_request_confirmation',
        '当用户明确要求正式出图且专业校核通过时，提交当前版本供用户查看预览并等待本人决定。不得代替确认。',
        {
          status: str,
          version: { type: 'string' },
          candidate: { type: 'string' },
          request: { type: 'string' },
        },
      ],
      [
        'drawing_publish_approved',
        '仅在刚刚返回 approved 后调用一次，登记确认、应用、终审并核验正式交付。失败禁止重试。',
        { status: str, version: str, receipt: str, dxf: str, preview: str },
      ],
    )
  }
  if (process.env.DSH_DRAWING_TEST_RUN === '1') {
    definitions.length = 0
    definitions.push([
      'drawing_get_run',
      '读取隔离测试 Run 及清单版本。',
      { run: str, version: str },
    ])
    for (const [name, description] of [
      ['drawing_generate_candidate', '生成隔离测试候选'],
      ['drawing_validate_candidate', '校验隔离测试候选'],
      [
        'drawing_apply_approved_candidate',
        '应用已由用户独立确认的隔离测试候选',
      ],
    ] as const)
      definitions.push([
        name,
        description,
        {
          status: str,
          candidate: { type: 'string' },
          receipt: { type: 'string' },
          reason: { type: 'string' },
        },
      ])
  }
  if (process.env.DSH_CODEX_HOME)
    definitions.push([
      'drawing_request_review',
      '仅在用户明确要求独立复核时，使用 drawing_get_run 返回的阶段及完整版本委派 Codex 只读审查。可能消耗账户额度。返回已有意见或请求状态，禁止重试和正式交接。',
      {
        request: str,
        status: str,
        stage: str,
        version: str,
        role: str,
        inputHash: str,
        threadId: str,
        turnId: str,
        opinion: str,
        reused: bool,
      },
    ])
  for (const [name, description, properties] of definitions) {
    ctx.tools.register(
      defineTool({
        name,
        description,
        parameters: parameters(name),
        host: 'independent',
        output: {
          schema: { type: 'object', additionalProperties: false, properties },
          render: (_, value) => [{ type: 'text', text: JSON.stringify(value) }],
        },
        async execute(args, { agent, signal, callId }) {
          if (
            !agent ||
            ctx.agents.get(agent.id) !== agent ||
            agent.session.header.origin === 'subagent'
          )
            throw Error('仅主会话可操作')
          const result = await ctx.drawingReader(
            agent.id,
            name,
            toolArguments(name, args),
            signal,
            callId,
          )
          if (process.env.DSH_DRAWING_TEST_TRACE) {
            await appendFile(
              process.env.DSH_DRAWING_TEST_TRACE,
              JSON.stringify({ session: agent.id, callId, name, result }) +
                '\n',
              { mode: 0o600 },
            )
          }
          return z.record(z.string(), z.json()).parse(result)
        },
        presentCall: () => ({ card: 'generic', kind: 'other', title: name }),
      }),
    )
  }
}
