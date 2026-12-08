'use client'

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { fetchAll } from './fetchAll'
import { parseYmd, diffDays } from './schedule'
import { autoPhaseFor, openDateOf, type AutoPhase, type Risk, type StatusUpdate, type Decision } from './meeting'
import { ganttRowOf, type Actual, type GanttRow, type Milestone } from './ganttSummary'
import type { Baseline } from './baselines'
import type { Order, Project, ScheduleBar, ScheduleSet, ScheduleTask } from './types'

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
  gantt: GanttRow | null                       // 確定版・基準計画・実績・マイルストーンの集計（全体会議の工程管理と同じ）
  schedCount: number; hasFinal: boolean
  orders: Order[]
  pmNames: string[]                            // 進行管理の担当（担当者の割り当てから。なければ案件に入れた名前）
  reload: () => void
}

export function useProjectControl(project: Project | null): ProjectControl {
  const pid = project?.id
  const [st, setSt] = useState<Omit<ProjectControl, 'reload'>>({
    loading: true, auto: null, open: null, baseline: null, diff: null, multiNoFinal: false, last: null, risks: [], decisions: [], riskCols: false, gantt: null, schedCount: 0, hasFinal: false, orders: [], pmNames: [],
  })

  const load = useCallback(async () => {
    if (!project) return
    const [sc, tk, br, u, r, dc, probe, od, ms, ac, bl, asg, stf] = await Promise.all([
      supabase.from('pjb_schedules').select('*').eq('project_id', project.id).eq('kind', 'rough'),
      fetchAll(() => supabase.from('pjb_schedule_tasks').select('id, project_id, schedule_id, kind, sort_order, category, name, assignee').eq('project_id', project.id).eq('kind', 'rough')),
      fetchAll(() => supabase.from('pjb_schedule_bars').select('id, task_id, project_id, schedule_id, kind, start_week, length_weeks, start_date, end_date, label, color').eq('project_id', project.id).eq('kind', 'rough')),
      supabase.from('pjb_status_updates').select('*').eq('project_id', project.id).order('created_at', { ascending: false }).limit(1),
      fetchAll<Risk>(() => supabase.from('pjb_risks').select('*').eq('project_id', project.id).order('created_at', { ascending: false })),
      fetchAll<Decision>(() => supabase.from('pjb_meeting_decisions').select('*').eq('project_id', project.id).order('created_at', { ascending: false })),
      supabase.from('pjb_risks').select('severity').limit(1),
      fetchAll<Order>(() => supabase.from('pjb_orders').select('id, project_id, status, order_amount, delivered_at, invoice_received, invoice_due_date, paid').eq('project_id', project.id)),
      supabase.from('pjb_milestones').select('*').eq('project_id', project.id).order('sort_order'),
      supabase.from('pjb_task_actuals').select('task_id, actual_start, actual_end').eq('project_id', project.id),
      supabase.from('pjb_baselines').select('*').eq('project_id', project.id).eq('kind', 'schedule').is('superseded_at', null).limit(1),
      supabase.from('pjb_assignments').select('staff_id, role').eq('project_id', project.id).eq('role', '進行管理').order('created_at'),
      supabase.from('pjb_staff').select('id, name'),
    ])
    const scheds = (sc.error ? [] : sc.data || []) as ScheduleSet[]
    const tasks = tk.data as unknown as ScheduleTask[], bars = br.data as unknown as ScheduleBar[]
    const auto = autoPhaseFor(project, scheds, tasks, bars)
    const actuals = new Map(((ac.error ? [] : ac.data || []) as Actual[]).map(a => [a.task_id, a]))
    const gantt = ganttRowOf(project, scheds, tasks, bars, ((bl.error ? [] : bl.data || [])[0] ?? null) as Baseline | null, actuals, (ms.error ? [] : ms.data || []) as Milestone[])
    const open = openDateOf(project, auto?.openWeek)
    const baseline = project.baseline_open_date ? parseYmd(project.baseline_open_date) : null
    const staffName = new Map(((stf.error ? [] : stf.data) || []).map((x: { id: string; name: string }) => [x.id, x.name]))
    const assigned = ((asg.error ? [] : asg.data) || []).map((a: { staff_id: string }) => staffName.get(a.staff_id)).filter((n): n is string => !!n)
    setSt({
      loading: false, auto, open, baseline,
      diff: open && baseline ? diffDays(baseline, open.date) : null,
      multiNoFinal: scheds.length > 1 && !scheds.some(x => x.is_final),
      last: ((u.error ? [] : u.data || [])[0] ?? null) as StatusUpdate | null,
      risks: r.error ? [] : r.data,
      decisions: dc.error ? [] : dc.data,
      riskCols: !probe.error && !r.error,
      gantt, schedCount: scheds.length, hasFinal: scheds.some(x => x.is_final), orders: od.error ? [] : od.data,
      pmNames: assigned.length > 0 ? assigned : project.pm_name ? [project.pm_name] : [],
    })
  // project のオブジェクトではなく、id と、読み込みに関わる項目が変わったときだけ読み直す
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, project?.open_date, project?.schedule_base_date, project?.schedule_open_week, project?.baseline_open_date])

  useEffect(() => { load() }, [load])
  return { ...st, reload: load }
}
