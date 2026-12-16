import type { DrawingFile, Run } from '@dsh/shared/types/workflow'
export const names: Record<string, string> = {
  ceiling_layout: '天花布置图',
  lighting_circuit_layout: '顶面照明回路图',
  flooring_layout: '地面铺设图',
  wall_positioning: '墙体定位图',
  mep_point_layout: '机电点位图',
  low_voltage_layout: '弱电布置图',
  water_supply_layout: '给水布置图',
  drainage_layout: '排水布置图',
  plan_lighting_layout: '平面照明布置图',
  plan_lighting_circuit_layout: '平面照明回路图',
  prepare_target_ceiling: '准备天花数据',
  analyze_target_ceiling: '天花空间分析',
  design_target_ceiling: '生成天花方案',
  review_target_ceiling_design: '方案校核',
  approve_target_ceiling_design: '人工确认方案',
  apply_target_ceiling_layout: '应用设计并出图',
  review_final_ceiling_layout: '最终校核',
  'target-design-primary-preview': '平面底图',
  'target-ceiling-semantics-overlay': '天花语义分析图',
  'equipment-candidate-overlay': '设备识别图',
  'target-design-normalized-dxf': '标准化设计底图',
  'target-floor-plan-source': '原始平面图',
  'target-space-semantics': '空间语义模型',
  'target-ceiling-analysis': '天花分析报告',
  'target-ceiling-semantics': '天花语义模型',
  'target-equipment': '设备识别结果',
  'target-design-cad': '设计底图数据',
  'final-ceiling-cad-output': '天花成图',
  'final-ceiling-layout-dxf': '天花布置图',
  created: '已创建',
  running: '进行中',
  in_progress: '进行中',
  completed: '已完成',
  pending: '待执行',
  failed: '失败',
  blocked: '已阻塞',
  waiting_review: '待审核',
  awaiting_review: '待审核',
  abandoned: '已放弃',
  superseded: '已替代',
  cancelled: '已取消',
  unknown: '未知',
}
export const title = (key: string) => names[key] ?? key
export const runTitle = (r: Run) =>
  r.store +
  ' · ' +
  title(r.drawing) +
  ' · ' +
  (r.id.split('--').at(-1) ?? '').toUpperCase()
export const picture = (f: DrawingFile) =>
  ['png', 'jpg', 'jpeg', 'webp'].includes(f.format)
export const size = (b: number) =>
  b < 1024
    ? b + ' B'
    : b < 1048576
      ? Math.round(b / 1024) + ' KB'
      : (b / 1048576).toFixed(1) + ' MB'
