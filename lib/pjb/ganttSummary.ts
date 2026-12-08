import { addDays, diffDays, parseYmd, roughWeekStart } from './schedule'
import type { Baseline, ScheduleSnapshot } from './baselines'
import type { Project, ScheduleBar, ScheduleSet, ScheduleTask } from './types'

// 工程管理（全体会議）の1案件ぶんの集計。既存のスケジュール（確定版／1つだけの版）を読むだけで、編集はしない。
// 当初＝基準計画（保存したスナップショット）／最新＝確定版／実績＝工程ごとの実績日。
// 判断する材料がないものは、日付を作らず null のまま（＝判定不可）にする。予定日を過ぎても、実績がなければ完了とはみなさない。
export type Span = { start: Date; end: Date }
export type Actual = { task_id: string; actual_start: string | null; actual_end: string | null }
export type Milestone = { id: string; project_id: string; kind: string; name: string; planned_date: string | null; baseline_date: string | null; actual_date: string | null; sort_order: number }
export const MILESTONE_KINDS = ['確認申請', '着工', '完了検査', '引渡し', 'OPEN'] as const

export type TaskLine = { id: string; category: string; name: string; latest: Span[]; base: Span[]; actual: Span | null; baseEnd: Date | null; latestEnd: Date | null; overdueNoActual: boolean }
export type GanttRow = {
  pick: ScheduleSet | null
  viaOnly: boolean
  latest: Span | null                // 最新（確定版）の、最初のバー〜最後のバー
  base: Span | null                  // 当初（基準計画）
  actual: Span | null                // 実績（最初の実績開始〜最後の実績完了。完了していない工程があれば、今日まで）
  endDiff: number | null             // 最新の終了 − 当初の終了（日。プラス＝遅れ）
  tasks: TaskLine[]
  milestones: Milestone[]
  overdueNoActual: number            // 予定を過ぎたのに、完了の実績がない工程の数（遅延ではなく、実績の入力待ち）
  gaps: string[]                     // 判定できない理由
}

export const weekSpan = (baseYmd: string, startWeek: number, length: number): Span => {
  const b = parseYmd(baseYmd)
  return { start: roughWeekStart(b, startWeek), end: addDays(roughWeekStart(b, startWeek + length), -1) }
}
const union = (spans: Span[]): Span | null => spans.length === 0 ? null : {
  start: new Date(Math.min(...spans.map(s => s.start.getTime()))), end: new Date(Math.max(...spans.map(s => s.end.getTime()))),
}

export function ganttRowOf(
  project: Project, scheds: ScheduleSet[], tasks: ScheduleTask[], bars: ScheduleBar[],
  baseline: Baseline | null, actuals: Map<string, Actual>, milestones: Milestone[], now: Date = new Date(),
): GanttRow {
  const gaps: string[] = []
  const final = scheds.find(s => s.is_final)
  const pick = final ?? (scheds.length === 1 ? scheds[0] : null)
  const empty: GanttRow = { pick, viaOnly: !final, latest: null, base: null, actual: null, endDiff: null, tasks: [], milestones, overdueNoActual: 0, gaps }
  if (scheds.length === 0) { gaps.push('概算スケジュールなし'); return empty }
  if (!pick) { gaps.push('確定版が未設定'); return empty }
  if (!project.schedule_base_date) { gaps.push('スケジュールの開始月が未設定'); return empty }
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())

  const myTasks = tasks.filter(t => (t.schedule_id ?? scheds[0].id) === pick.id).sort((a, b) => a.sort_order - b.sort_order)
  const barsOf = (id: string) => bars.filter(b => b.task_id === id && b.start_week != null && b.length_weeks != null)
  const snap: ScheduleSnapshot | null = baseline?.snapshot ?? null
  const snapBase = snap?.base_date ?? null
  if (!baseline) gaps.push('基準計画なし（当初が不明）')
  else if (!snap) gaps.push('基準計画の工程が未保存')
  else if (!snapBase) gaps.push('基準計画の開始月が不明')

  let overdueNoActual = 0
  const lines: TaskLine[] = myTasks.map(t => {
    const latest = barsOf(t.id).map(b => weekSpan(project.schedule_base_date as string, b.start_week as number, b.length_weeks as number))
    const baseSpans = snap && snapBase ? snap.bars.filter(b => b.task_id === t.id && b.start_week != null && b.length_weeks != null).map(b => weekSpan(snapBase, b.start_week as number, b.length_weeks as number)) : []
    const a = actuals.get(t.id)
    const as = a?.actual_start ? parseYmd(a.actual_start) : null
    const ae = a?.actual_end ? parseYmd(a.actual_end) : null
    const actual: Span | null = as || ae ? { start: as ?? (ae as Date), end: ae ?? today } : null
    const latestEnd = union(latest)?.end ?? null
    const od = !ae && !!latestEnd && latestEnd < today
    if (od) overdueNoActual++
    return { id: t.id, category: t.category, name: t.name, latest, base: baseSpans, actual, baseEnd: union(baseSpans)?.end ?? null, latestEnd, overdueNoActual: od }
  })
  const latest = union(lines.flatMap(l => l.latest))
  const base = union(lines.flatMap(l => l.base))
  const actualSpans = lines.map(l => l.actual).filter((x): x is Span => !!x)
  if (!latest) gaps.push('版にバーがない')
  const actual = union(actualSpans)
  if (!actual) gaps.push('実績が未入力')
  return {
    pick, viaOnly: !final, latest, base, actual,
    endDiff: latest && base ? diffDays(base.end, latest.end) : null,
    tasks: lines, milestones, overdueNoActual, gaps,
  }
}

// 工程の遅れ（最新の終了が、当初より後ろ）。基準がなければ判定不可＝null
export const isScheduleDelayed = (r: GanttRow) => r.endDiff !== null && r.endDiff > 0
