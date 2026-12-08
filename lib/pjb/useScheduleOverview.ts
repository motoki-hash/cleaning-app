'use client'

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { fetchAll } from './fetchAll'
import type { Baseline } from './baselines'
import type { Actual, Milestone } from './ganttSummary'
import type { ScheduleBar, ScheduleSet, ScheduleTask } from './types'

// 工程管理（全体会議）用：全案件の概算スケジュール・基準計画・実績・マイルストーンを読む。読むだけ（編集はスケジュール画面）。
// テーブルがまだ無いとき（パッチ040・041の前）は、その分は空にして、フラグで知らせる。
export type ScheduleOverview = {
  loading: boolean
  scheds: Map<string, ScheduleSet[]>
  tasks: Map<string, ScheduleTask[]>
  bars: Map<string, ScheduleBar[]>
  baselines: Map<string, Baseline>        // 案件ID → いまの基準計画
  actuals: Map<string, Actual>            // 工程ID → 実績
  milestones: Map<string, Milestone[]>
  need040: boolean; need041: boolean
}
const group = <T extends { project_id: string }>(list: T[]) => { const m = new Map<string, T[]>(); for (const x of list) m.set(x.project_id, [...(m.get(x.project_id) ?? []), x]); return m }

export function useScheduleOverview(enabled: boolean) {
  const [d, setD] = useState<ScheduleOverview>({ loading: true, scheds: new Map(), tasks: new Map(), bars: new Map(), baselines: new Map(), actuals: new Map(), milestones: new Map(), need040: false, need041: false })
  const load = useCallback(async () => {
    const [sc, tk, br, bl, ac, ms] = await Promise.all([
      fetchAll<ScheduleSet>(() => supabase.from('pjb_schedules').select('*').eq('kind', 'rough')),
      fetchAll<ScheduleTask>(() => supabase.from('pjb_schedule_tasks').select('id, project_id, schedule_id, kind, sort_order, category, name, assignee').eq('kind', 'rough')),
      fetchAll<ScheduleBar>(() => supabase.from('pjb_schedule_bars').select('id, task_id, project_id, schedule_id, kind, start_week, length_weeks, start_date, end_date, label, color').eq('kind', 'rough')),
      fetchAll<Baseline>(() => supabase.from('pjb_baselines').select('*').eq('kind', 'schedule').is('superseded_at', null)),
      fetchAll<Actual & { project_id: string }>(() => supabase.from('pjb_task_actuals').select('task_id, project_id, actual_start, actual_end')),
      fetchAll<Milestone>(() => supabase.from('pjb_milestones').select('*').order('sort_order')),
    ])
    setD({
      loading: false,
      scheds: group(sc.error ? [] : sc.data), tasks: group(tk.error ? [] : tk.data), bars: group(br.error ? [] : br.data),
      baselines: new Map((bl.error ? [] : bl.data).map(b => [b.project_id, b])),
      actuals: new Map((ac.error ? [] : ac.data).map(a => [a.task_id, a])),
      milestones: group(ms.error ? [] : ms.data),
      need040: !!bl.error || !!ac.error, need041: !!ms.error,
    })
  }, [])
  useEffect(() => { if (enabled) load() }, [enabled, load])
  return { ...d, reload: load }
}
