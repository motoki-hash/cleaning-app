import { supabase } from '@/lib/supabase'
import type { Project, ScheduleSet, ScheduleTask, ScheduleBar } from './types'

// 基準計画（当初）の履歴。上書きはしない：新しい基準を入れるとき、前の基準に「終了」の日時を付けて、新しい行を足す。
// パッチ040の前（テーブルがないとき）は、何もしないで { ok: false, missing: true } を返す。
export type Baseline = {
  id: string; project_id: string; kind: 'open' | 'schedule'; open_date: string | null; schedule_id: string | null
  snapshot: ScheduleSnapshot | null; label: string; note: string; set_by: string; set_at: string; superseded_at: string | null
}
export type ScheduleSnapshot = {
  base_date: string | null   // 基準にした時点の、スケジュールの開始月（週番号を日付にする元。あとで変わっても、基準は動かさない）
  schedule: Pick<ScheduleSet, 'id' | 'name' | 'kind' | 'open_week' | 'open_label' | 'months'>
  tasks: Array<Pick<ScheduleTask, 'id' | 'category' | 'name' | 'sort_order'>>
  bars: Array<Pick<ScheduleBar, 'task_id' | 'start_week' | 'length_weeks' | 'start_date' | 'end_date' | 'label' | 'color'>>
}
export type BaselineResult = { ok: boolean; missing?: boolean; error?: string }

const isMissing = (m: string) => /relation|does not exist|schema cache|Could not find/i.test(m)

async function replaceCurrent(projectId: string, kind: 'open' | 'schedule', row: Partial<Baseline>): Promise<BaselineResult> {
  const now = new Date().toISOString()
  const end = await supabase.from('pjb_baselines').update({ superseded_at: now }).eq('project_id', projectId).eq('kind', kind).is('superseded_at', null)
  if (end.error) return isMissing(end.error.message) ? { ok: false, missing: true } : { ok: false, error: end.error.message }
  const ins = await supabase.from('pjb_baselines').insert({ project_id: projectId, kind, ...row })
  if (ins.error) return { ok: false, error: ins.error.message }
  return { ok: true }
}

// 当初OPEN日を、履歴に残す（date が null＝空にした）。label は、固定した理由の見出し
export async function recordOpenBaseline(projectId: string, date: string | null, note: string, label: string, setBy = ''): Promise<BaselineResult> {
  if (!date) {
    const r = await supabase.from('pjb_baselines').update({ superseded_at: new Date().toISOString() }).eq('project_id', projectId).eq('kind', 'open').is('superseded_at', null)
    return r.error ? (isMissing(r.error.message) ? { ok: false, missing: true } : { ok: false, error: r.error.message }) : { ok: true }
  }
  return replaceCurrent(projectId, 'open', { open_date: date, note, label, set_by: setBy })
}

// 版（スケジュール）を、基準計画として保存する。そのときの工程とバーをそのまま写す（あとで版を直しても、基準は変わらない）
export async function recordScheduleBaseline(project: Pick<Project, 'id' | 'schedule_base_date'>, sched: ScheduleSet, tasks: ScheduleTask[], bars: ScheduleBar[], note: string, setBy = ''): Promise<BaselineResult> {
  const ids = new Set(tasks.map(t => t.id))
  const projectId = project.id
  const snapshot: ScheduleSnapshot = {
    base_date: project.schedule_base_date ?? null,
    schedule: { id: sched.id, name: sched.name, kind: sched.kind, open_week: sched.open_week ?? null, open_label: sched.open_label ?? null, months: sched.months ?? null },
    tasks: tasks.map(t => ({ id: t.id, category: t.category, name: t.name, sort_order: t.sort_order })),
    bars: bars.filter(b => ids.has(b.task_id)).map(b => ({ task_id: b.task_id, start_week: b.start_week, length_weeks: b.length_weeks, start_date: b.start_date, end_date: b.end_date, label: b.label, color: b.color })),
  }
  return replaceCurrent(projectId, 'schedule', { schedule_id: sched.id, snapshot, label: `基準計画：${sched.name}`, note, set_by: setBy })
}

export async function loadBaselines(projectId: string, kind?: 'open' | 'schedule'): Promise<{ list: Baseline[]; missing: boolean }> {
  let q = supabase.from('pjb_baselines').select('*').eq('project_id', projectId).order('set_at', { ascending: false })
  if (kind) q = q.eq('kind', kind)
  const { data, error } = await q
  if (error) return { list: [], missing: isMissing(error.message) }
  return { list: (data || []) as Baseline[], missing: false }
}
