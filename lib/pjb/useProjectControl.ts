'use client'

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { fetchAll } from './fetchAll'
import { parseYmd, diffDays } from './schedule'
import { autoPhaseFor, openDateOf, type AutoPhase, type Risk, type StatusUpdate, type Decision } from './meeting'
import type { Project, ScheduleSet } from './types'

// 1つの案件について、全体会議と同じ情報（フェーズ・OPEN・更新・リスク・決定事項）を読む。
// 案件ページ側の表示用。全体会議と同じテーブル・同じ判定の関数を使うので、数字は一致する。
export type ProjectControl = {
  loading: boolean
  auto: AutoPhase | null                       // 確定した版（なければ版が1つの案件はその版）からの自動フェーズ
  open: ReturnType<typeof openDateOf>          // 最新のOPEN見込み
  baseline: Date | null                        // 当初OPEN日
  diff: number | null                          // 当初との差（日。プラス＝遅れ）
  multiNoFinal: boolean                        // 版が複数あるのに確定の印がない（OPEN見込みは出せない）
  last: StatusUpdate | null
  risks: Risk[]
  decisions: Decision[]
  riskCols: boolean                            // false＝パッチ037の前
  reload: () => void
}

export function useProjectControl(project: Project | null): ProjectControl {
  const pid = project?.id
  const [st, setSt] = useState<Omit<ProjectControl, 'reload'>>({
    loading: true, auto: null, open: null, baseline: null, diff: null, multiNoFinal: false, last: null, risks: [], decisions: [], riskCols: false,
  })

  const load = useCallback(async () => {
    if (!project) return
    const [sc, tk, br, u, r, dc, probe] = await Promise.all([
      supabase.from('pjb_schedules').select('*').eq('project_id', project.id).eq('kind', 'rough'),
      fetchAll(() => supabase.from('pjb_schedule_tasks').select('id, project_id, schedule_id, category').eq('project_id', project.id).eq('kind', 'rough')),
      fetchAll(() => supabase.from('pjb_schedule_bars').select('id, task_id, schedule_id, start_week, length_weeks').eq('project_id', project.id).eq('kind', 'rough')),
      supabase.from('pjb_status_updates').select('*').eq('project_id', project.id).order('created_at', { ascending: false }).limit(1),
      fetchAll<Risk>(() => supabase.from('pjb_risks').select('*').eq('project_id', project.id).order('created_at', { ascending: false })),
      fetchAll<Decision>(() => supabase.from('pjb_meeting_decisions').select('*').eq('project_id', project.id).order('created_at', { ascending: false })),
      supabase.from('pjb_risks').select('severity').limit(1),
    ])
    const scheds = (sc.error ? [] : sc.data || []) as ScheduleSet[]
    const auto = autoPhaseFor(project, scheds, tk.data, br.data)
    const open = openDateOf(project, auto?.openWeek)
    const baseline = project.baseline_open_date ? parseYmd(project.baseline_open_date) : null
    setSt({
      loading: false, auto, open, baseline,
      diff: open && baseline ? diffDays(baseline, open.date) : null,
      multiNoFinal: scheds.length > 1 && !scheds.some(x => x.is_final),
      last: ((u.error ? [] : u.data || [])[0] ?? null) as StatusUpdate | null,
      risks: r.error ? [] : r.data,
      decisions: dc.error ? [] : dc.data,
      riskCols: !probe.error && !r.error,
    })
  // project のオブジェクトではなく、id と、読み込みに関わる項目が変わったときだけ読み直す
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, project?.open_date, project?.schedule_base_date, project?.schedule_open_week, project?.baseline_open_date])

  useEffect(() => { load() }, [load])
  return { ...st, reload: load }
}
