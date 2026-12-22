'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import ScheduleActuals from './ScheduleActuals'
import Shell from '../../components/Shell'
import RoughPrintSheet from './RoughPrintSheet'
import PreopenPrintSheet from './PreopenPrintSheet'
import PrintPreviewModal from '../../components/PrintPreviewModal'
import Gantt, { type GanttBar, type GanttCol } from '../../components/Gantt'
import { isCommitEnter } from '../../components/ui'
import { periodName, periodLabelOf } from '@/lib/pjb/periods'
import { setUndoHandlers, clearUndoHandlers } from '@/lib/pjb/undo'
import { useProjectData } from '@/lib/pjb/useProjectData'
import {
  BAR_COLORS, CATEGORY_OPTIONS, OPEN_LABEL_PRESETS, openLabelOf, BAND_COLORS, bandFill, colorForCategory, DEFAULT_MONTHS, MONTH_OPTIONS, roughCols, zeroCols, ROUGH_TEMPLATE, PREOPEN_TEMPLATE, DEFAULT_OPEN_WEEK,
  roughWeekRange, roughGroups, roughWeekNumbers, roughToZeroPosition, zeroToRoughPosition, convertBarWeeks, fmtMd, fmtYmdJp, parseYmd, toYmd, addDays, diffDays, kindLabel, zeroWeekLabel, WEEKS_PER_MONTH, barText, stripDuration, WEEKS_PER_MONTH_ZERO, WEEKS_PER_MONTH_CALENDAR, roughBarWeeksExcludingBreaks, daysExcludingBreaks,
} from '@/lib/pjb/schedule'
import { breakInRange, weekBreakInfo } from '@/lib/pjb/holidays'
import type { Project, ScheduleBand, ScheduleBar, ScheduleKind, ScheduleSet, ScheduleTask } from '@/lib/pjb/types'

const ZOOM = { s: 0.7, m: 1, l: 1.3 } as const
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']

// 保存した雛形（種類ごとに1つ）。概算・ゼロ工程表は週の位置、OPEN前は日付の基準からの日数で持つ
type TemplateBar = {
  start_week?: number | null; length_weeks?: number | null
  start_offset?: number | null; end_offset?: number | null
  label: string; color: string
}
type TemplateTask = { category: string; name: string; assignee: string; bars: TemplateBar[] }
type SavedTemplate = {
  kind: ScheduleKind
  data: { tasks: TemplateTask[]; open_week?: number | null }
  anchor: string | null
  source_project_name: string | null
  updated_at: string
}

type BarEdit =
  | { mode: 'edit'; bar: ScheduleBar }
  | { mode: 'new'; taskId: string; start: number; len: number }

export default function SchedulePage() {
  const { id } = useParams<{ id: string }>()
  const { project, loading, notFound, reload } = useProjectData(id, { registerUndo: false })
  const [kind, setKindState] = useState<ScheduleKind>('rough')
  useEffect(() => {
    try { const k = localStorage.getItem('pjb_schedule_kind'); if (k === 'zero' || k === 'rough' || k === 'preopen') setKindState(k) } catch {}
  }, [])
  const setKind = (k: ScheduleKind) => {
    setKindState(k)
    try { localStorage.setItem('pjb_schedule_kind', k) } catch {}
  }
  const [tasks, setTasks] = useState<ScheduleTask[]>([])
  const [bars, setBars] = useState<ScheduleBar[]>([])
  const [ready, setReady] = useState(false)
  const [setupError, setSetupError] = useState('')
  const [barEdit, setBarEdit] = useState<BarEdit | null>(null)
  const [bandMode, setBandMode] = useState(false)   // 塗りつぶしモード（ドラッグで週の範囲を選ぶ）
  const [bandEdit, setBandEdit] = useState<{ band: ScheduleBand; isNew: boolean } | null>(null)
  const [taskEdit, setTaskEdit] = useState<ScheduleTask | 'new' | null>(null)
  const [busy, setBusy] = useState(false)
  // 「版」（例：社内用・投資家用）。種類（ゼロ工程表／概算／OPEN前）ごとに複数持てる
  const [schedules, setSchedules] = useState<ScheduleSet[]>([])
  const [dragVersion, setDragVersion] = useState<string | null>(null)   // 版の入れ替えでつかんでいる版
  const [overVersion, setOverVersion] = useState<string | null>(null)
  const [schedulesReady, setSchedulesReady] = useState(false)   // SQLパッチ010が済んでいるときだけ true
  const [activeIds, setActiveIds] = useState<Partial<Record<ScheduleKind, string>>>({})
  const [showPreview, setShowPreview] = useState(false)
  const [schedDialog, setSchedDialog] = useState<'add' | 'rename' | 'copyTo' | 'copyKind' | null>(null)
  useEffect(() => {
    try { const raw = localStorage.getItem(`pjb_sched_active_${id}`); if (raw) setActiveIds(JSON.parse(raw)) } catch {}
  }, [id])
  const pickSchedule = (k: ScheduleKind, sid: string | null) => {
    setActiveIds(prev => {
      const next = { ...prev }
      if (sid) next[k] = sid; else delete next[k]
      try { localStorage.setItem(`pjb_sched_active_${id}`, JSON.stringify(next)) } catch {}
      return next
    })
  }
  const [templates, setTemplates] = useState<Partial<Record<ScheduleKind, SavedTemplate>>>({})
  const loadTemplates = useCallback(async () => {
    const { data, error } = await supabase.from('pjb_schedule_templates').select('*')
    if (error || !data) return   // テーブルがまだない場合は、標準の雛形を使う
    const map: Partial<Record<ScheduleKind, SavedTemplate>> = {}
    for (const t of data as SavedTemplate[]) map[t.kind] = t
    setTemplates(map)
  }, [])
  useEffect(() => { loadTemplates() }, [loadTemplates])

  // ---- 元に戻す／やり直す（⌘Z / ⌘⇧Z）----
  // 変更の直前のスケジュール全体（行とバー）を保存しておき、戻すときは差分をデータベースに反映する
  type Snap = { tasks: ScheduleTask[]; bars: ScheduleBar[] }
  const stateRef = useRef<Snap>({ tasks: [], bars: [] })
  stateRef.current = { tasks, bars }
  const [undoStack, setUndoStack] = useState<Snap[]>([])
  const [redoStack, setRedoStack] = useState<Snap[]>([])
  const pushHistory = () => {
    const snap = { tasks: stateRef.current.tasks, bars: stateRef.current.bars }
    setUndoStack(p => [...p.slice(-49), snap])
    setRedoStack([])
  }
  const [zoom, setZoom] = useState<keyof typeof ZOOM>('m')
  useEffect(() => {
    try { const z = localStorage.getItem('pjb_schedule_zoom'); if (z === 's' || z === 'm' || z === 'l') setZoom(z) } catch {}
  }, [])
  const changeZoom = (z: keyof typeof ZOOM) => {
    setZoom(z)
    try { localStorage.setItem('pjb_schedule_zoom', z) } catch {}
  }

  const loadSchedule = useCallback(async () => {
    const [t, b, sc] = await Promise.all([
      supabase.from('pjb_schedule_tasks').select('*').eq('project_id', id).order('sort_order'),
      supabase.from('pjb_schedule_bars').select('*').eq('project_id', id),
      supabase.from('pjb_schedules').select('*').eq('project_id', id).order('sort_order').order('created_at'),
    ])
    const err = t.error || b.error
    if (err) { setSetupError(err.message); setReady(true); return }
    setSetupError('')
    // 版のテーブル（SQLパッチ010）がまだないときは、従来どおり1つだけのスケジュールとして扱う
    setSchedulesReady(!sc.error)
    setSchedules(sc.error ? [] : (sc.data || []) as ScheduleSet[])
    setTasks((t.data || []) as ScheduleTask[])
    setBars((b.data || []) as ScheduleBar[])
    setReady(true)
  }, [id])

  useEffect(() => { loadSchedule() }, [loadSchedule])

  const restoreSnapshot = async (target: Snap) => {
    setBusy(true)
    const cur = stateRef.current
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
    const curTasks = new Map(cur.tasks.map(t => [t.id, t]))
    const curBars = new Map(cur.bars.map(b => [b.id, b]))
    const taskUp = target.tasks.filter(t => !same(curTasks.get(t.id), t))
    const barUp = target.bars.filter(b => !same(curBars.get(b.id), b))
    const keepTasks = new Set(target.tasks.map(t => t.id))
    const keepBars = new Set(target.bars.map(b => b.id))
    const errors: string[] = []
    if (taskUp.length) { const r = await supabase.from('pjb_schedule_tasks').upsert(taskUp); if (r.error) errors.push(r.error.message) }
    if (barUp.length) { const r = await supabase.from('pjb_schedule_bars').upsert(barUp); if (r.error) errors.push(r.error.message) }
    const delBars = cur.bars.filter(b => !keepBars.has(b.id)).map(b => b.id)
    if (delBars.length) { const r = await supabase.from('pjb_schedule_bars').delete().in('id', delBars); if (r.error) errors.push(r.error.message) }
    const delTasks = cur.tasks.filter(t => !keepTasks.has(t.id)).map(t => t.id)
    if (delTasks.length) { const r = await supabase.from('pjb_schedule_tasks').delete().in('id', delTasks); if (r.error) errors.push(r.error.message) }
    setBusy(false)
    if (errors.length) alert(`元に戻せませんでした：${errors[0]}`)
    await loadSchedule()
  }

  const undo = async () => {
    if (busy || undoStack.length === 0) return
    const target = undoStack[undoStack.length - 1]
    const current = { tasks: stateRef.current.tasks, bars: stateRef.current.bars }
    setUndoStack(p => p.slice(0, -1))
    setRedoStack(p => [...p, current])
    await restoreSnapshot(target)
  }
  const redo = async () => {
    if (busy || redoStack.length === 0) return
    const target = redoStack[redoStack.length - 1]
    const current = { tasks: stateRef.current.tasks, bars: stateRef.current.bars }
    setRedoStack(p => p.slice(0, -1))
    setUndoStack(p => [...p, current])
    await restoreSnapshot(target)
  }
  const undoRef = useRef(undo)
  const redoRef = useRef(redo)
  undoRef.current = undo
  redoRef.current = redo
  const dialogOpenRef = useRef(false)
  dialogOpenRef.current = !!barEdit || !!taskEdit

  // ⌘Z・ボタンは、Shell（共通の枠）から呼ばれる。スケジュールのページでは、スケジュールの操作を戻す
  useEffect(() => {
    setUndoHandlers({
      undo: () => { if (!dialogOpenRef.current) undoRef.current() },
      redo: () => { if (!dialogOpenRef.current) redoRef.current() },
      canUndo: undoStack.length > 0 && !busy,
      canRedo: redoStack.length > 0 && !busy,
      owner: 'schedule',
    })
    return () => clearUndoHandlers('schedule')
  }, [undoStack.length, redoStack.length, busy])

  const kindSchedules = useMemo(() => schedules.filter(sc => sc.kind === kind), [schedules, kind])
  const activeSchedule = kindSchedules.find(sc => sc.id === activeIds[kind]) ?? kindSchedules[0] ?? null
  const kindTasks = useMemo(
    () => tasks
      .filter(t => t.kind === kind && (!schedulesReady || (t.schedule_id ?? kindSchedules[0]?.id) === activeSchedule?.id))
      .sort((a, b) => a.sort_order - b.sort_order),
    [tasks, kind, schedulesReady, kindSchedules, activeSchedule?.id],
  )
  const kindBars = useMemo(() => {
    const ids = new Set(kindTasks.map(t => t.id))
    return bars.filter(b => b.kind === kind && ids.has(b.task_id))
  }, [bars, kind, kindTasks])

  // 今の版のIDを返す（まだ版がなければ「標準」を作る）。版のテーブルがない場合は null
  const ensureScheduleId = async (): Promise<string | null> => {
    if (!schedulesReady) return null
    if (activeSchedule) return activeSchedule.id
    const { data, error } = await supabase.from('pjb_schedules').insert({ project_id: id, kind, name: '標準', sort_order: 0 }).select('id').single()
    if (error || !data) throw new Error(error?.message || '版を作成できませんでした')
    pickSchedule(kind, data.id)
    return data.id
  }

  const updateProject = async (patch: Partial<Project>) => {
    const { error } = await supabase.from('pjb_projects').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
    if (error) { alert(`保存に失敗しました：${error.message}`); return }
    reload()
  }

  // ---- 雛形の読み込み ----
  const seedTemplate = async () => {
    pushHistory()
    setBusy(true)
    try {
      const saved = templates[kind]
      const savedTasks = saved?.data?.tasks?.length ? saved.data.tasks : null
      // 保存した雛形があればそれを、なければ標準の雛形を使う
      const source: TemplateTask[] = savedTasks ?? (kind !== 'preopen'
        ? ROUGH_TEMPLATE.map(t => ({ category: t.category, name: t.name, assignee: '', bars: t.bars.map(b => ({ start_week: b.start, length_weeks: b.len, label: b.label, color: b.color })) }))
        : PREOPEN_TEMPLATE.map(t => ({ ...t, bars: [] })))

      // OPEN前スケジュールの日付は、基準（OPEN日／表示開始日）からの日数で保存してあるので、この案件の基準に合わせて置く
      const anchorDate = kind === 'preopen'
        ? (saved?.anchor === 'open' ? (openDate ?? addDays(previewStart, 48)) : previewStart)
        : previewStart

      const sid = await ensureScheduleId()
      const sidPatch = sid ? { schedule_id: sid } : {}
      const { data, error } = await supabase.from('pjb_schedule_tasks').insert(
        source.map((t, i) => ({ project_id: id, kind, ...sidPatch, sort_order: i + 1, category: t.category, name: t.name, assignee: t.assignee || '' }))
      ).select('id, sort_order')
      if (error || !data) throw new Error(error?.message || '作成に失敗しました')
      const byOrder = new Map(data.map((r: { id: string; sort_order: number }) => [r.sort_order, r.id]))
      const rows = source.flatMap((t, i) => t.bars.map(b => ({
        task_id: byOrder.get(i + 1), project_id: id, kind, ...sidPatch, label: b.label, color: b.color,
        ...(kind !== 'preopen'
          ? { start_week: b.start_week, length_weeks: b.length_weeks }
          : { start_date: toYmd(addDays(anchorDate, b.start_offset ?? 0)), end_date: toYmd(addDays(anchorDate, b.end_offset ?? b.start_offset ?? 0)) }),
      })))
      if (rows.length) {
        const { error: e2 } = await supabase.from('pjb_schedule_bars').insert(rows)
        if (e2) throw new Error(e2.message)
      }
      const openWeek = savedTasks && saved?.data?.open_week != null ? saved.data.open_week : DEFAULT_OPEN_WEEK
      // 版にもOPEN予定を入れる（パッチ027の前は、列がないので何も起きない）
      if (sid && kind !== 'preopen') await supabase.from('pjb_schedules').update({ open_week: openWeek }).eq('id', sid).is('open_week', null)
      if (project && kind === 'rough' && project.schedule_open_week == null) await updateProject({ schedule_open_week: openWeek })
      if (project && kind === 'zero' && project.zero_open_week == null) await updateProject({ zero_open_week: openWeek })
      await loadSchedule()
    } catch (e) {
      alert(e instanceof Error ? e.message : '雛形の読み込みに失敗しました')
    }
    setBusy(false)
  }

  // 今の案件のスケジュールを、新しい案件の雛形として保存する（種類ごとに1つ。上書き）
  const saveAsTemplate = async () => {
    if (!project) return
    if (!confirm(`この案件の「${kindLabel[kind]}」を、新しい案件の雛形として保存します。\n今ある雛形は、これで置き換わります。よろしいですか？`)) return
    const anchorDate = kind === 'preopen' ? (openDate ?? previewStart) : null
    const tasksData: TemplateTask[] = kindTasks.map(t => ({
      category: t.category, name: t.name, assignee: t.assignee,
      bars: kindBars.filter(b => b.task_id === t.id).map(b => kind !== 'preopen'
        ? { start_week: b.start_week, length_weeks: b.length_weeks, label: b.label, color: b.color }
        : { start_offset: diffDays(anchorDate!, parseYmd(b.start_date!)), end_offset: diffDays(anchorDate!, parseYmd(b.end_date!)), label: b.label, color: b.color }),
    }))
    setBusy(true)
    const { error } = await supabase.from('pjb_schedule_templates').upsert({
      kind,
      data: { tasks: tasksData, open_week: kind === 'preopen' ? null : openWeekNow },
      anchor: kind === 'preopen' ? (openDate ? 'open' : 'start') : null,
      source_project_name: project.name,
      updated_at: new Date().toISOString(),
    })
    setBusy(false)
    if (error) { alert(`雛形を保存できませんでした：${error.message}（SQLパッチ009を実行していない場合は、先に実行してください）`); return }
    await loadTemplates()
    alert('雛形として保存しました。新しい案件で「雛形を読み込む」を押すと、この内容が出ます。')
  }

  // ---- 版（社内用・投資家用など）の管理 ----
  const copyContent = async (
    srcTasks: ScheduleTask[], srcBars: ScheduleBar[],
    target: { projectId: string; scheduleId: string; dayShift: number; kind?: ScheduleKind; mapWeeks?: (start: number, len: number) => [number, number] },
  ) => {
    if (srcTasks.length === 0) return
    const toKind = target.kind ?? kind
    const { data, error } = await supabase.from('pjb_schedule_tasks').insert(
      srcTasks.map((t, i) => ({
        project_id: target.projectId, kind: toKind, schedule_id: target.scheduleId, sort_order: i + 1,
        category: t.category, name: t.name, assignee: t.assignee,
      }))
    ).select('id, sort_order')
    if (error || !data) throw new Error(error?.message || 'コピーに失敗しました')
    const byOrder = new Map(data.map((r: { id: string; sort_order: number }) => [r.sort_order, r.id]))
    const shift = (d: string | null) => (d ? toYmd(addDays(parseYmd(d), target.dayShift)) : null)
    const rows = srcTasks.flatMap((t, i) => srcBars.filter(b => b.task_id === t.id).map(b => ({
      task_id: byOrder.get(i + 1), project_id: target.projectId, kind: toKind, schedule_id: target.scheduleId,
      ...(() => {
        if (!target.mapWeeks || b.start_week == null || b.length_weeks == null) return { start_week: b.start_week, length_weeks: b.length_weeks }
        const [s, l] = target.mapWeeks(b.start_week, b.length_weeks)
        return { start_week: s, length_weeks: l }
      })(), start_date: shift(b.start_date), end_date: shift(b.end_date),
      label: b.label, color: b.color,
    })))
    if (rows.length) {
      const { error: e2 } = await supabase.from('pjb_schedule_bars').insert(rows)
      if (e2) throw new Error(e2.message)
    }
  }

  // 版の並びを入れ替える（つかんだ版を、落とした版の位置へ）
  const moveVersion = async (fromId: string, toId: string) => {
    if (fromId === toId) return
    const list = [...kindSchedules]
    const from = list.findIndex(x => x.id === fromId), to = list.findIndex(x => x.id === toId)
    if (from < 0 || to < 0) return
    const firstId = list[0]?.id
    const [moved] = list.splice(from, 1)
    list.splice(to, 0, moved)
    const orderOf = new Map(list.map((x, i) => [x.id, i]))
    setSchedules(prev => prev.map(x => orderOf.has(x.id) ? { ...x, sort_order: orderOf.get(x.id)! } : x).sort((a, b) => a.sort_order - b.sort_order))
    // 版に紐づいていない古い工程は、これまで先頭の版のものとして扱っていたので、先頭が変わる前に今の先頭に紐づけておく
    if (firstId) {
      await supabase.from('pjb_schedule_tasks').update({ schedule_id: firstId }).eq('project_id', id).eq('kind', kind).is('schedule_id', null)
      await supabase.from('pjb_schedule_bars').update({ schedule_id: firstId }).eq('project_id', id).eq('kind', kind).is('schedule_id', null)
    }
    const results = await Promise.all(list.map((x, i) => supabase.from('pjb_schedules').update({ sort_order: i }).eq('id', x.id)))
    const failed = results.find(r => r.error)
    if (failed?.error) alert(`並び順を保存できませんでした：${failed.error.message}`)
    await loadSchedule()
  }

  const createSchedule = async (name: string, copy: boolean) => {
    if (!schedulesReady) return
    setBusy(true)
    try {
      const nextOrder = (kindSchedules.reduce((m, sc) => Math.max(m, sc.sort_order), -1)) + 1
      const { data, error } = await supabase.from('pjb_schedules').insert({ project_id: id, kind, name, sort_order: nextOrder, ...(versionMonths ? { months } : {}), ...(copy ? bandsPayload() : {}), ...(copy && versionNotes ? { notes } : {}), ...(copy ? openPayload() : {}), ...(versionBase && baseYmd ? { base_date: baseYmd } : {}) }).select('id').single()
      if (error || !data) throw new Error(error?.message || '作成できませんでした')
      if (copy) await copyContent(kindTasks, kindBars, { projectId: id, scheduleId: data.id, dayShift: 0 })
      pickSchedule(kind, data.id)
      await loadSchedule()
    } catch (e) {
      alert(e instanceof Error ? e.message : '作成できませんでした')
    }
    setBusy(false)
  }

  const renameSchedule = async (name: string) => {
    if (!activeSchedule) return
    setBusy(true)
    const { error } = await supabase.from('pjb_schedules').update({ name }).eq('id', activeSchedule.id)
    setBusy(false)
    if (error) { alert(`名前を変更できませんでした：${error.message}`); return }
    await loadSchedule()
  }

  // 概算スケジュールの版を「確定」にする（案件ごとに1つ）。もう一度押すと、外す
  const toggleFinal = async () => {
    if (!activeSchedule || kind !== 'rough') return
    setBusy(true)
    const makeFinal = !activeSchedule.is_final
    const off = await supabase.from('pjb_schedules').update({ is_final: false }).eq('project_id', id).eq('kind', 'rough')
    const on = makeFinal && !off.error ? await supabase.from('pjb_schedules').update({ is_final: true }).eq('id', activeSchedule.id) : null
    setBusy(false)
    const err = off.error ?? on?.error
    if (err) { alert(`確定の印をつけられませんでした：${err.message}`); return }
    if (makeFinal && versionBase) {
      const bases = new Map(kindSchedules.map(x => [x.id, (x.base_date ?? project?.schedule_base_date) ?? null] as [string, string | null]))
      await syncProjectBase(kindSchedules.map(x => ({ ...x, is_final: x.id === activeSchedule.id })), bases)
      reload()
    }
    await loadSchedule()
  }

  const deleteSchedule = async () => {
    if (!activeSchedule) return
    if (!confirm(`「${activeSchedule.name}」の${kindLabel[kind]}を削除します。中の工程とバーもすべて消えます（元に戻せません）。よろしいですか？`)) return
    setBusy(true)
    const { error } = await supabase.from('pjb_schedules').delete().eq('id', activeSchedule.id)
    setBusy(false)
    if (error) { alert(`削除できませんでした：${error.message}`); return }
    if (versionBase) {
      const rest = kindSchedules.filter(x => x.id !== activeSchedule.id)
      await syncProjectBase(rest, new Map(rest.map(x => [x.id, (x.base_date ?? project?.schedule_base_date) ?? null] as [string, string | null])))
      reload()
    }
    pickSchedule(kind, null)
    await loadSchedule()
  }

  // 別の案件に、今の版をコピーする（OPEN前スケジュールは、OPEN日のずれに合わせて日付をずらす）
  const copyToProject = async (targetId: string, name: string) => {
    if (!project) return
    setBusy(true)
    try {
      const { data: target, error: te } = await supabase.from('pjb_projects').select('id, name, open_date, period_no, period_label').eq('id', targetId).single()
      if (te || !target) throw new Error(te?.message || 'コピー先の案件が見つかりません')
      const { data: existing } = await supabase.from('pjb_schedules').select('sort_order').eq('project_id', targetId).eq('kind', kind)
      const nextOrder = ((existing || []).reduce((m: number, r: { sort_order: number }) => Math.max(m, r.sort_order), -1)) + 1
      const { data: created, error } = await supabase.from('pjb_schedules').insert({ project_id: targetId, kind, name, sort_order: nextOrder, ...(versionMonths ? { months } : {}), ...bandsPayload(), ...(versionNotes ? { notes } : {}), ...openPayload() }).select('id').single()
      if (error || !created) throw new Error(error?.message || 'コピーに失敗しました')
      const dayShift = kind === 'preopen' && project.open_date && target.open_date
        ? diffDays(parseYmd(project.open_date), parseYmd(target.open_date)) : 0
      try {
        await copyContent(kindTasks, kindBars, { projectId: targetId, scheduleId: created.id, dayShift })
      } catch (err) {
        await supabase.from('pjb_schedules').delete().eq('id', created.id)
        throw err
      }
      alert(`「${periodName(target.name, periodLabelOf(target))}」に、「${name}」としてコピーしました。`)
    } catch (e) {
      alert(e instanceof Error ? e.message : 'コピーに失敗しました')
    }
    setBusy(false)
  }

  // 同じ案件の、概算スケジュール ⇄ ゼロ工程表 に、今の版をコピーする（新しい版として追加。週の位置は月ごとに換算）
  const copyToOtherKind = async (name: string) => {
    if (!project || (kind !== 'rough' && kind !== 'zero')) return
    const toKind: ScheduleKind = kind === 'rough' ? 'zero' : 'rough'
    setBusy(true)
    try {
      const pos = kind === 'rough' ? roughToZeroPosition(roughBase, months) : zeroToRoughPosition(roughBase, months)
      const { data: existing } = await supabase.from('pjb_schedules').select('sort_order').eq('project_id', id).eq('kind', toKind)
      const nextOrder = ((existing || []).reduce((m: number, r: { sort_order: number }) => Math.max(m, r.sort_order), -1)) + 1
      const { data: created, error } = await supabase.from('pjb_schedules').insert({ project_id: id, kind: toKind, name, sort_order: nextOrder, ...(versionMonths ? { months } : {}), ...bandsPayload(convertBarWeeks(pos)), ...openPayload(pos) }).select('id').single()
      if (error || !created) throw new Error(error?.message || 'コピーに失敗しました')
      try {
        await copyContent(kindTasks, kindBars, { projectId: id, scheduleId: created.id, dayShift: 0, kind: toKind, mapWeeks: convertBarWeeks(pos) })
      } catch (err) {
        // 途中で失敗したら、できかけの空の版を残さない
        await supabase.from('pjb_schedules').delete().eq('id', created.id)
        throw err
      }
      pickSchedule(toKind, created.id)
      setKind(toKind)
      await loadSchedule()
      reload()
      alert(`${kindLabel[toKind]}に、「${name}」としてコピーしました。週の位置は、月ごとに合わせて換算しています。`)
    } catch (e) {
      alert(e instanceof Error ? e.message : 'コピーに失敗しました')
    }
    setBusy(false)
  }

  // ---- バー操作 ----
  const barToPatch = (start: number, len: number): Partial<ScheduleBar> => {
    if (kind !== 'preopen') return { start_week: start, length_weeks: len }
    const base = previewStart
    return { start_date: toYmd(addDays(base, start)), end_date: toYmd(addDays(base, start + len - 1)) }
  }

  const changeBar = async (barId: string, start: number, len: number) => {
    pushHistory()
    const patch = barToPatch(start, len)
    setBars(prev => prev.map(b => b.id === barId ? { ...b, ...patch } : b))
    const { error } = await supabase.from('pjb_schedule_bars').update(patch).eq('id', barId)
    if (error) { alert(`保存に失敗しました：${error.message}`); loadSchedule() }
  }

  const saveBar = async (edit: BarEdit, v: { label: string; color: string; start: number; len: number; startDate: string; endDate: string }) => {
    pushHistory()
    const patch: Partial<ScheduleBar> = kind !== 'preopen'
      ? { start_week: v.start, length_weeks: v.len }
      : { start_date: v.startDate, end_date: v.endDate < v.startDate ? v.startDate : v.endDate }
    setBusy(true)
    const { error } = edit.mode === 'edit'
      ? await supabase.from('pjb_schedule_bars').update({ ...patch, label: v.label, color: v.color }).eq('id', edit.bar.id)
      : await supabase.from('pjb_schedule_bars').insert({
          ...patch, label: v.label, color: v.color, task_id: edit.taskId, project_id: id, kind,
          ...(schedulesReady ? { schedule_id: tasks.find(t => t.id === edit.taskId)?.schedule_id ?? activeSchedule?.id ?? null } : {}),
        })
    setBusy(false)
    if (error) { alert(`保存に失敗しました：${error.message}`); return }
    setBarEdit(null)
    loadSchedule()
  }

  const deleteBar = async (barId: string) => {
    pushHistory()
    setBusy(true)
    await supabase.from('pjb_schedule_bars').delete().eq('id', barId)
    setBusy(false)
    setBarEdit(null)
    loadSchedule()
  }

  // ---- 行（工程）操作 ----
  const saveTask = async (existing: ScheduleTask | 'new', v: { category: string; name: string; assignee: string }) => {
    pushHistory()
    setBusy(true)
    let sid: string | null = null
    try { if (existing === 'new') sid = await ensureScheduleId() } catch (e) { setBusy(false); alert(e instanceof Error ? e.message : '保存に失敗しました'); return }
    const { error } = existing === 'new'
      ? await supabase.from('pjb_schedule_tasks').insert({
          project_id: id, kind, ...(sid ? { schedule_id: sid } : {}), sort_order: (kindTasks[kindTasks.length - 1]?.sort_order || 0) + 1, ...v,
        })
      : await supabase.from('pjb_schedule_tasks').update(v).eq('id', existing.id)
    setBusy(false)
    if (error) { alert(`保存に失敗しました：${error.message}`); return }
    setTaskEdit(null)
    loadSchedule()
  }

  const deleteTask = async (taskId: string) => {
    pushHistory()
    setBusy(true)
    await supabase.from('pjb_schedule_tasks').delete().eq('id', taskId)
    setBusy(false)
    setTaskEdit(null)
    loadSchedule()
  }

  // ---- 複製 ----
  const duplicateBar = async (barId: string, start?: number, len?: number) => {
    const bar = bars.find(b => b.id === barId)
    if (!bar) return
    pushHistory()
    const colCount = kind === 'zero' ? zeroColCount : roughColCount
    let patch: Partial<ScheduleBar>
    if (start != null && len != null) patch = barToPatch(start, len)
    else if (kind !== 'preopen') {
      // 同じ長さのバーを、すぐ右隣（入りきらなければ右端）に置く
      const l = bar.length_weeks || 1
      patch = { start_week: Math.min((bar.start_week || 0) + l, Math.max(0, colCount - l)), length_weeks: l }
    } else {
      const sd = parseYmd(bar.start_date!), ed = parseYmd(bar.end_date!)
      const n = diffDays(sd, ed) + 1
      patch = { start_date: toYmd(addDays(sd, n)), end_date: toYmd(addDays(ed, n)) }
    }
    setBusy(true)
    const { error } = await supabase.from('pjb_schedule_bars').insert({
      task_id: bar.task_id, project_id: id, kind, label: bar.label, color: bar.color, ...patch,
      ...(schedulesReady ? { schedule_id: bar.schedule_id ?? activeSchedule?.id ?? null } : {}),
    })
    setBusy(false)
    if (error) { alert(`複製に失敗しました：${error.message}`); return }
    loadSchedule()
  }

  const duplicateTask = async (task: ScheduleTask) => {
    pushHistory()
    setBusy(true)
    const { data: created, error } = await supabase.from('pjb_schedule_tasks').insert({
      project_id: id, kind, sort_order: 9999, category: task.category, name: `${task.name}（コピー）`, assignee: task.assignee,
      ...(schedulesReady ? { schedule_id: task.schedule_id ?? activeSchedule?.id ?? null } : {}),
    }).select('id').single()
    if (error || !created) { setBusy(false); alert(`複製に失敗しました：${error?.message}`); return }
    const copies = bars.filter(b => b.task_id === task.id).map(b => ({
      task_id: created.id, project_id: id, kind, ...(schedulesReady ? { schedule_id: task.schedule_id ?? activeSchedule?.id ?? null } : {}), start_week: b.start_week, length_weeks: b.length_weeks,
      start_date: b.start_date, end_date: b.end_date, label: b.label, color: b.color,
    }))
    if (copies.length) await supabase.from('pjb_schedule_bars').insert(copies)
    // 元の行のすぐ下に並べる
    const order = kindTasks.map(t => t.id)
    order.splice(order.indexOf(task.id) + 1, 0, created.id)
    await Promise.all(order.map((tid, i) => supabase.from('pjb_schedule_tasks').update({ sort_order: i + 1 }).eq('id', tid)))
    setBusy(false)
    setTaskEdit(null)
    loadSchedule()
  }

  // ドラッグで行を移動（toIndex は移動後の位置）
  const reorderTask = async (taskId: string, toIndex: number) => {
    const from = kindTasks.findIndex(t => t.id === taskId)
    if (from < 0 || from === toIndex) return
    pushHistory()
    const order = [...kindTasks]
    const [moved] = order.splice(from, 1)
    order.splice(toIndex, 0, moved)
    const orderMap = new Map(order.map((t, i) => [t.id, i + 1]))
    setTasks(prev => prev.map(t => orderMap.has(t.id) ? { ...t, sort_order: orderMap.get(t.id)! } : t))
    const results = await Promise.all(order.map((t, i) => supabase.from('pjb_schedule_tasks').update({ sort_order: i + 1 }).eq('id', t.id)))
    if (results.some(r => r.error)) { alert('並べ替えの保存に失敗しました'); loadSchedule() }
  }

  const moveTask = async (taskId: string, dir: -1 | 1) => {
    const idx = kindTasks.findIndex(t => t.id === taskId)
    const j = idx + dir
    if (idx < 0 || j < 0 || j >= kindTasks.length) return
    pushHistory()
    const order = [...kindTasks]
    ;[order[idx], order[j]] = [order[j], order[idx]]
    setBusy(true)
    await Promise.all(order.map((t, i) => supabase.from('pjb_schedule_tasks').update({ sort_order: i + 1 }).eq('id', t.id)))
    setBusy(false)
    loadSchedule()
  }

  // ---- 表示範囲 ----
  // 概算スケジュールの基準日。未設定のときは今月を1ヶ月目として仮表示する
  // 1ヶ月目の開始日（基準日）は版ごと（パッチ054の前は、案件で1つ）
  const versionBase = activeSchedule && 'base_date' in activeSchedule && kind === 'rough' ? activeSchedule : null
  const baseYmd = (versionBase ? (versionBase.base_date ?? project?.schedule_base_date) : project?.schedule_base_date) ?? null
  const roughBase = useMemo(() => {
    if (baseYmd) return parseYmd(baseYmd)
    const t = new Date()
    return new Date(t.getFullYear(), t.getMonth(), 1)
  }, [baseYmd])
  // 他の画面（全体会議・進行の状況など）は、案件の基準日と「確定版（なければ、1つだけの版）」を使うので、その版の基準日を案件側にも入れる
  const syncProjectBase = async (list: ScheduleSet[], bases: Map<string, string | null>) => {
    const primary = list.find(x => x.is_final) ?? (list.length === 1 ? list[0] : list[0])
    if (!primary) return
    const v = bases.get(primary.id) ?? null
    if (v && v !== (project?.schedule_base_date ?? null)) await supabase.from('pjb_projects').update({ schedule_base_date: v }).eq('id', id)
  }
  const saveBaseDate = async (v: string | null) => {
    if (versionBase && activeSchedule) {
      const { error } = await supabase.from('pjb_schedules').update({ base_date: v }).eq('id', activeSchedule.id)
      if (error) { alert(`保存に失敗しました：${error.message}`); return }
      const bases = new Map(kindSchedules.map(x => [x.id, (x.id === activeSchedule.id ? v : x.base_date ?? project?.schedule_base_date) ?? null] as [string, string | null]))
      await syncProjectBase(kindSchedules, bases)
      await loadSchedule()
      reload()
    } else await updateProject({ schedule_base_date: v })
  }
  // 表示する期間は版ごと（パッチ024の前は、案件で1つ）
  const versionMonths = activeSchedule && 'months' in activeSchedule ? activeSchedule : null
  const months = versionMonths?.months ?? project?.schedule_months ?? DEFAULT_MONTHS
  // 範囲の塗りつぶし（版ごと。パッチ025の前は使えない）
  const bandsReady = !!activeSchedule && 'bands' in activeSchedule && kind !== 'preopen'
  const bands: ScheduleBand[] = bandsReady ? (activeSchedule!.bands ?? []) : []
  const bandsPayload = (map?: (start: number, len: number) => [number, number]) =>
    bandsReady ? { bands: bands.map(b => { if (!map) return b; const [start, len] = map(b.start, b.len); return { ...b, start, len } }) } : {}
  // 版のコピー先に引き継ぐOPEN予定（週の位置を換算するときは pos を渡す）
  const openPayload = (pos?: (i: number) => number) =>
    openVersion ? { open_week: openWeekNow == null ? null : pos ? pos(openWeekNow) : openWeekNow, open_label: openVersion.open_label ?? null } : {}
  const saveBands = async (next: ScheduleBand[]) => {
    if (!activeSchedule) return
    const { error } = await supabase.from('pjb_schedules').update({ bands: next }).eq('id', activeSchedule.id)
    if (error) { alert(`保存に失敗しました：${error.message}`); return }
    await loadSchedule()
  }
  // 備考欄は版ごと（パッチ026の前は、案件で1つ）
  const versionNotes = activeSchedule && 'notes' in activeSchedule && kind !== 'preopen' ? activeSchedule : null
  const projectNotes = (kind === 'zero' ? project?.zero_notes : project?.schedule_notes) || ''
  const notes = versionNotes ? (versionNotes.notes ?? projectNotes) : projectNotes
  const saveNotes = async (v: string) => {
    if (versionNotes && activeSchedule) {
      const { error } = await supabase.from('pjb_schedules').update({ notes: v }).eq('id', activeSchedule.id)
      if (error) { alert(`保存に失敗しました：${error.message}`); return }
      await loadSchedule()
    } else await updateProject(kind === 'zero' ? { zero_notes: v } : { schedule_notes: v })
  }
  // OPEN予定の週・OPENの列の文言は版ごと（パッチ027の前は、案件で1つ）
  const openVersion = activeSchedule && 'open_week' in activeSchedule && kind !== 'preopen' ? activeSchedule : null
  const projectOpenWeek = (kind === 'zero' ? project?.zero_open_week : project?.schedule_open_week) ?? null
  const openWeekNow = openVersion ? (openVersion.open_week ?? null) : projectOpenWeek
  const openLabelNow = openVersion ? openVersion.open_label : project?.schedule_open_label
  const openLabelReady = !!openVersion || (!!project && 'schedule_open_label' in project)
  const openLabelText = openLabelOf({ schedule_open_label: openLabelNow })
  const saveOpenWeek = async (w: number | null) => {
    if (openVersion && activeSchedule) {
      const { error } = await supabase.from('pjb_schedules').update({ open_week: w }).eq('id', activeSchedule.id)
      if (error) { alert(`保存に失敗しました：${error.message}`); return }
      // 人員の負荷予測などは案件のOPEN予定を使うので、先頭（左端）の版を変えたときだけ、案件側にも入れる
      if (kindSchedules[0]?.id === activeSchedule.id) {
        await supabase.from('pjb_projects').update(kind === 'zero' ? { zero_open_week: w } : { schedule_open_week: w }).eq('id', id)
      }
      await loadSchedule()
      reload()
    } else await updateProject(kind === 'zero' ? { zero_open_week: w } : { schedule_open_week: w })
  }
  const saveOpenLabel = async (v: string | null) => {
    if (openVersion && activeSchedule) {
      const { error } = await supabase.from('pjb_schedules').update({ open_label: v }).eq('id', activeSchedule.id)
      if (error) { alert(`保存に失敗しました：${error.message}`); return }
      await loadSchedule()
    } else await updateProject({ schedule_open_label: v })
  }
  const changeMonths = async (m: number) => {
    if (versionMonths && activeSchedule) {
      const { error } = await supabase.from('pjb_schedules').update({ months: m }).eq('id', activeSchedule.id)
      if (error) { alert(`保存に失敗しました：${error.message}`); return }
      await loadSchedule()
    } else await updateProject({ schedule_months: m })
  }
  const roughColCount = useMemo(() => roughCols(roughBase, months), [roughBase, months])
  const zeroColCount = zeroCols(months)
  const weekLabel = useCallback((i: number) => {
    const [s, e] = roughWeekRange(roughBase, i)
    return `${fmtYmdJp(s)}〜${fmtMd(e)}`
  }, [roughBase])

  const openDate = project?.open_date ? parseYmd(project.open_date) : null
  const previewStart = useMemo(() => {
    if (project?.preopen_start_date) return parseYmd(project.preopen_start_date)
    if (openDate) return addDays(openDate, -48)
    const t = new Date()
    return new Date(t.getFullYear(), t.getMonth(), t.getDate())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.preopen_start_date, project?.open_date])

  const preopenCols = useMemo(() => {
    let end = openDate ? openDate : addDays(previewStart, 48)
    for (const b of kindBars) if (b.kind === 'preopen' && b.end_date) { const e = parseYmd(b.end_date); if (e > end) end = e }
    return Math.max(14, diffDays(previewStart, end) + 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kindBars, previewStart, project?.open_date])

  const gantt = useMemo(() => {
    if (kind === 'zero') {
      // ゼロ工程表: 日付・祝日は考慮しない（1ヶ月＝4週×12ヶ月）
      const openWeek = openWeekNow
      const cols: GanttCol[] = Array.from({ length: zeroColCount }, (_, i) => ({
        top: `第${(i % WEEKS_PER_MONTH) + 1}週`,
        tag: openWeek === i ? openLabelText : undefined,
        shade: openWeek === i ? 'open' : undefined,
      }))
      const groups = Array.from({ length: months }, (_, m) => ({ label: `${m + 1}ヶ月目`, span: WEEKS_PER_MONTH }))
      const ganttBars: GanttBar[] = kindBars
        .filter(b => b.start_week != null && b.length_weeks != null)
        .map(b => ({ id: b.id, rowId: b.task_id, start: b.start_week!, len: b.length_weeks!, label: barText(b.label, b.color, b.length_weeks!, 'week', WEEKS_PER_MONTH_ZERO), color: b.color }))
      return { cols, groups, ganttBars, baseCw: 40 }
    }
    if (kind === 'rough') {
      const openWeek = openWeekNow
      const weekNos = roughWeekNumbers(roughBase, months)
      const cols: GanttCol[] = Array.from({ length: roughColCount }, (_, i) => {
        const [ws, we] = roughWeekRange(roughBase, i)
        const info = weekBreakInfo(ws)
        return {
          top: `${weekNos[i]}週`,
          sub: `(${fmtMd(ws)})`,
          tag: openWeek === i ? openLabelText : info && openWeek !== i ? info.brk.short : undefined,
          note: `${fmtYmdJp(ws)}〜${fmtMd(we)}${info ? `｜${info.brk.name}` : ''}`,
          shade: openWeek === i ? 'open' : info ? 'break' : undefined,
          partial: info ? [info.from, info.to] : undefined,
        }
      })
      const groups = roughGroups(roughBase, months).map(g => ({ label: `${g.year}年${g.month + 1}月`, sub: `${g.n}ヶ月目`, span: g.span }))
      const ganttBars: GanttBar[] = kindBars
        .filter(b => b.start_week != null && b.length_weeks != null)
        .map(b => ({ id: b.id, rowId: b.task_id, start: b.start_week!, len: b.length_weeks!, label: barText(b.label, b.color, roughBarWeeksExcludingBreaks(roughBase, b.start_week!, b.length_weeks!), 'week', WEEKS_PER_MONTH_CALENDAR), color: b.color }))
      return { cols, groups, ganttBars, baseCw: 40 }
    }
    const cols: GanttCol[] = Array.from({ length: preopenCols }, (_, i) => {
      const d = addDays(previewStart, i)
      const wd = d.getDay()
      const isOpen = openDate ? diffDays(d, openDate) === 0 : false
      const brk = breakInRange(d, d)
      return {
        top: `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`,
        sub: WEEKDAYS[wd],
        note: brk?.name,
        shade: isOpen ? 'open' : brk ? 'break' : wd === 6 ? 'sat' : wd === 0 ? 'sun' : undefined,
      }
    })
    const groups: { label: string; span: number }[] = []
    for (let i = 0; i < preopenCols; i++) {
      const d = addDays(previewStart, i)
      const label = `${d.getFullYear()}年${d.getMonth() + 1}月`
      if (groups.length && groups[groups.length - 1].label === label) groups[groups.length - 1].span++
      else groups.push({ label, span: 1 })
    }
    const ganttBars: GanttBar[] = kindBars
      .filter(b => b.start_date && b.end_date)
      .flatMap(b => {
        const s = diffDays(previewStart, parseYmd(b.start_date!))
        const e = diffDays(previewStart, parseYmd(b.end_date!))
        if (e < 0 || s >= preopenCols) return []
        const cs = Math.max(0, s), ce = Math.min(preopenCols - 1, e)
        return [{ id: b.id, rowId: b.task_id, start: cs, len: ce - cs + 1, label: barText(b.label, b.color, daysExcludingBreaks(parseYmd(b.start_date!), parseYmd(b.end_date!)), 'day'), color: b.color }]
      })
    return { cols, groups, ganttBars, baseCw: 40 }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, kindBars, preopenCols, previewStart, openWeekNow, openLabelText, roughBase, project?.open_date, months, roughColCount, zeroColCount])

  // ---- バーの選択・コピー・貼り付け・削除（⌘C / ⌘V / Delete）----
  const [selBarIds, setSelBarIds] = useState<string[]>([])
  const [selCell, setSelCell] = useState<{ rowId: string; col: number } | null>(null)
  // コピーした内容。複数のバーは、行・位置の相対的な並びをそのまま覚える
  const [clip, setClip] = useState<Array<{ rowOffset: number; startOffset: number; len: number; label: string; color: string }> | null>(null)
  const [notice, setNotice] = useState('')
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const say = (m: string) => {
    setNotice(m)
    if (noticeTimer.current) clearTimeout(noticeTimer.current)
    noticeTimer.current = setTimeout(() => setNotice(''), 4000)
  }
  useEffect(() => { setSelBarIds([]); setSelCell(null) }, [kind, activeSchedule?.id])

  // バーの位置（概算・ゼロ工程表は週の番号、OPEN前は表示開始日からの日数）と長さ
  const barPos = (b: ScheduleBar) => (kind !== 'preopen'
    ? { start: b.start_week ?? 0, len: b.length_weeks || 1 }
    : { start: diffDays(previewStart, parseYmd(b.start_date!)), len: diffDays(parseYmd(b.start_date!), parseYmd(b.end_date!)) + 1 })

  const copySelectedBars = () => {
    const picked = bars.filter(b => selBarIds.includes(b.id))
    if (picked.length === 0) return
    const withRow = picked.map(b => ({ b, row: kindTasks.findIndex(t => t.id === b.task_id), ...barPos(b) })).filter(x => x.row >= 0)
    const baseRow = Math.min(...withRow.map(x => x.row))
    const baseStart = Math.min(...withRow.map(x => x.start))
    setClip(withRow.map(x => ({ rowOffset: x.row - baseRow, startOffset: x.start - baseStart, len: x.len, label: x.b.label, color: x.b.color })))
    say(`${withRow.length}個のバーをコピーしました。貼り付けたい場所の空きマスをクリックして、⌘V（Ctrl+V）を押してください`)
  }

  const pasteClip = async () => {
    if (!clip || clip.length === 0) return
    if (!selCell) { say('貼り付ける場所の空きマスを、先に1回クリックしてください'); return }
    const total = gantt.cols.length
    const baseRow = kindTasks.findIndex(t => t.id === selCell.rowId)
    if (baseRow < 0) return
    const rows: Array<Record<string, unknown>> = []
    let skipped = 0
    for (const c of clip) {
      const task = kindTasks[baseRow + c.rowOffset]
      if (!task) { skipped++; continue }          // 行が足りないぶんは貼り付けない
      const len = Math.min(c.len, total)
      const col = Math.max(0, Math.min(selCell.col + c.startOffset, total - len))
      rows.push({
        task_id: task.id, project_id: id, kind, label: c.label, color: c.color,
        ...(kind !== 'preopen'
          ? { start_week: col, length_weeks: len }
          : { start_date: toYmd(addDays(previewStart, col)), end_date: toYmd(addDays(previewStart, col + len - 1)) }),
        ...(schedulesReady ? { schedule_id: task.schedule_id ?? activeSchedule?.id ?? null } : {}),
      })
    }
    if (rows.length === 0) { say('貼り付ける行がありません'); return }
    pushHistory()
    setBusy(true)
    const { error } = await supabase.from('pjb_schedule_bars').insert(rows)
    setBusy(false)
    if (error) { alert(`貼り付けに失敗しました：${error.message}`); return }
    say(skipped > 0 ? `${rows.length}個を貼り付けました（行が足りず、${skipped}個は貼り付けられませんでした）` : `${rows.length}個のバーを貼り付けました`)
    loadSchedule()
  }

  // 複数選択したバーを、まとめて横に動かす（dx＝動かすマス数）
  const moveBars = async (ids: string[], dx: number) => {
    const targets = bars.filter(b => ids.includes(b.id))
    if (targets.length === 0 || dx === 0) return
    pushHistory()
    const patches = targets.map(b => ({
      id: b.id,
      patch: (kind !== 'preopen'
        ? { start_week: Math.max(0, (b.start_week ?? 0) + dx) }
        : { start_date: toYmd(addDays(parseYmd(b.start_date!), dx)), end_date: toYmd(addDays(parseYmd(b.end_date!), dx)) }) as Partial<ScheduleBar>,
    }))
    setBars(prev => prev.map(b => { const p = patches.find(x => x.id === b.id); return p ? { ...b, ...p.patch } : b }))
    const results = await Promise.all(patches.map(p => supabase.from('pjb_schedule_bars').update(p.patch).eq('id', p.id)))
    if (results.some(r => r.error)) { alert('移動の保存に失敗しました'); loadSchedule() }
  }

  const deleteSelectedBars = async () => {
    const ids = selBarIds.filter(i => bars.some(b => b.id === i))
    if (ids.length === 0) return
    pushHistory()
    setSelBarIds([])
    await supabase.from('pjb_schedule_bars').delete().in('id', ids)
    say(`${ids.length}個のバーを削除しました（⌘Zで元に戻せます）`)
    loadSchedule()
  }

  const editKeysRef = useRef({ copy: copySelectedBars, paste: pasteClip, del: deleteSelectedBars })
  editKeysRef.current = { copy: copySelectedBars, paste: pasteClip, del: deleteSelectedBars }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (dialogOpenRef.current) return
      const mod = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      if (mod && k === 'c') {
        if (window.getSelection()?.toString()) return   // 文字を選んでいるときは、ふつうのコピーを優先
        e.preventDefault(); editKeysRef.current.copy()
      } else if (mod && k === 'v') {
        e.preventDefault(); editKeysRef.current.paste()
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault(); editKeysRef.current.del()
      } else if (e.key === 'Escape') {
        setSelBarIds([]); setSelCell(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  if (notFound) return <div className="p-8 text-center text-slate-400 text-[14px]">プロジェクトが見つかりません</div>
  if (loading || !project || !ready) {
    return <Shell projectId={id} active="schedule"><p className="text-center text-[14px] text-slate-400 py-10">読み込み中…</p></Shell>
  }

  // 版が複数あるとき（または名前を付けたとき）だけ、PDFのタイトルに版の名前を入れる
  const printName = activeSchedule && (kindSchedules.length > 1 || activeSchedule.name !== '標準') ? activeSchedule.name : undefined

  const rawNeedsPatch = setupError && /pjb_schedule|schema cache|does not exist/i.test(setupError)

  const leftCols = kind !== 'preopen'
    ? [{ label: 'No.', width: 44 }, { label: '区分', width: 84 }, { label: '工程', width: 190 }]
    : [{ label: 'No.', width: 44 }, { label: '区分', width: 84 }, { label: 'タスク', width: 230 }, { label: '担当', width: 100 }]
  const rows = kindTasks.map((t, i) => ({
    id: t.id,
    left: kind !== 'preopen' ? [i + 1, t.category, t.name] : [i + 1, t.category, t.name, t.assignee],
  }))

  const openBarEditById = (barId: string) => {
    const bar = bars.find(b => b.id === barId)
    if (bar) setBarEdit({ mode: 'edit', bar })
  }

  const sheet = kind !== 'preopen'
    ? <RoughPrintSheet mode={kind} project={{ ...project, schedule_base_date: baseYmd }} tasks={kindTasks} bars={kindBars} scheduleName={printName} months={months} bands={bands} notes={versionNotes ? notes : undefined} openWeek={openWeekNow} openLabel={openLabelText} />
    : <PreopenPrintSheet project={project} tasks={kindTasks} bars={kindBars} start={previewStart} cols={preopenCols} scheduleName={printName} />

  return (
    <Shell projectId={id} projectName={project.name} projectStatus={project.status} active="schedule" wide onQuickAdded={reload}>
      <style>{`@media print { @page { size: A3 landscape; margin: 10mm; } body { background: #fff !important; } }`}</style>

      <div className="flex items-center justify-between gap-2 mb-4 print:hidden">
        <div className="flex gap-1 rounded-lg bg-slate-200 p-1">
          {(['zero', 'rough', 'preopen'] as ScheduleKind[]).map(k => (
            <button key={k} onClick={() => setKind(k)}
              className={`px-4 py-1.5 rounded-md text-[14px] font-medium whitespace-nowrap ${kind === k ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'}`}>
              {kindLabel[k]}
            </button>
          ))}
        </div>
        <div className="hidden sm:flex items-center gap-1.5 ml-auto mr-2 text-[13px] text-slate-500">
          表示サイズ
          <div className="flex gap-0.5 rounded-lg bg-slate-200 p-0.5">
            {([['s', '小'], ['m', '標準'], ['l', '大']] as const).map(([k, label]) => (
              <button key={k} onClick={() => changeZoom(k)}
                className={`px-2.5 py-1 rounded-md text-[13px] ${zoom === k ? 'bg-white text-blue-700 shadow-sm font-medium' : 'text-slate-600'}`}>{label}</button>
            ))}
          </div>
        </div>
        <button onClick={() => setShowPreview(true)} className="hidden sm:block text-[13.5px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50">大きくプレビュー</button>
        <button onClick={() => window.print()} className="hidden sm:block text-[13.5px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50">印刷／PDF</button>
      </div>

      {/* 版（社内用・投資家用など） */}
      {schedulesReady && (
        <div className="flex items-center gap-2 flex-wrap mb-4 print:hidden">
          <span className="text-[12.5px] text-slate-500 mr-1">版</span>
          {kindSchedules.map(sc => (
            <button
              key={sc.id} onClick={() => pickSchedule(kind, sc.id)}
              onDoubleClick={() => { pickSchedule(kind, sc.id); setSchedDialog('rename') }}
              draggable={kindSchedules.length > 1}
              title={`ダブルクリックで名前を変更${kindSchedules.length > 1 ? '／つかんで左右に動かすと並びを入れ替え' : ''}`}
              onDragStart={e => { setDragVersion(sc.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', sc.id) }}
              onDragOver={e => { if (dragVersion) { e.preventDefault(); setOverVersion(sc.id) } }}
              onDragLeave={() => setOverVersion(v => (v === sc.id ? null : v))}
              onDrop={e => { e.preventDefault(); const from = dragVersion; setDragVersion(null); setOverVersion(null); if (from) moveVersion(from, sc.id) }}
              onDragEnd={() => { setDragVersion(null); setOverVersion(null) }}
              className={`text-[13.5px] px-3 py-1.5 rounded-full border whitespace-nowrap ${kindSchedules.length > 1 ? 'cursor-grab active:cursor-grabbing' : ''} ${dragVersion === sc.id ? 'opacity-40' : ''} ${
                overVersion === sc.id && dragVersion && dragVersion !== sc.id ? 'ring-2 ring-blue-400 ' : ''
              }${
                activeSchedule?.id === sc.id ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
              }`}
            >
              {sc.name}{sc.is_final ? <span className={`ml-1.5 text-[11px] px-1.5 py-0.5 rounded ${activeSchedule?.id === sc.id ? 'bg-white/25' : 'bg-emerald-50 text-emerald-700'}`}>確定</span> : null}
            </button>
          ))}
          <button onClick={() => setSchedDialog('add')} disabled={busy}
            className="text-[13px] px-3 py-1.5 rounded-full border border-dashed border-slate-300 bg-white text-slate-500 hover:text-slate-800">＋ 版を追加</button>
          {activeSchedule && (
            <span className="flex items-center gap-3 ml-2 text-[12.5px] text-slate-400">
              {kind === 'rough' && 'is_final' in activeSchedule && (
                <button onClick={toggleFinal} disabled={busy} className={activeSchedule.is_final ? 'text-emerald-700 hover:text-emerald-900' : 'hover:text-slate-700'} title="確定にすると、全体会議の「フェーズ」が、この版から自動で決まります">{activeSchedule.is_final ? '確定を外す' : 'この版を確定にする'}</button>
              )}
              <button onClick={() => setSchedDialog('rename')} className="hover:text-slate-700">名前を変更</button>
              <button onClick={() => createSchedule(`${activeSchedule.name}（コピー）`, true)} disabled={busy} className="hover:text-slate-700">複製</button>
              <button onClick={() => setSchedDialog('copyTo')} className="hover:text-slate-700">別の案件にコピー</button>
              {(kind === 'rough' || kind === 'zero') && (
                <button onClick={() => setSchedDialog('copyKind')} className="hover:text-slate-700">{kind === 'rough' ? 'ゼロ工程表にコピー' : '概算スケジュールにコピー'}</button>
              )}
              <button onClick={deleteSchedule} className="hover:text-rose-600">削除</button>
            </span>
          )}
        </div>
      )}

      {sheet}
      {showPreview && <PrintPreviewModal onClose={() => setShowPreview(false)}>{sheet}</PrintPreviewModal>}
      <div className="print:hidden">

      {rawNeedsPatch && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-[14px] text-amber-800 mb-4">
          スケジュール用のテーブルがまだありません。Supabase の SQL Editor で <b>supabase-pj-budget-patch-004.sql</b>（ゼロ工程表を使う場合は <b>patch-005</b> も）を実行してから、このページを再読み込みしてください。
        </div>
      )}
      {setupError && !rawNeedsPatch && <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-[14px] text-rose-700 mb-4">{setupError}</div>}

      {kind === 'rough' && !baseYmd && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-[13.5px] text-amber-800 mb-3 print:hidden">
          「1ヶ月目の開始日（基準日）」が未設定のため、今月を1ヶ月目として仮に表示しています。基準日を入れると、その月が1ヶ月目になります。
        </div>
      )}

      {/* 物件情報 */}
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 mb-4 grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3 text-[13.5px]">
        <Field label="物件名" value={project.name} onSave={v => v.trim() && updateProject({ name: v.trim() })} />
        <Field label="クライアント" value={project.client_name || ''} onSave={v => updateProject({ client_name: v || null })} />
        <Field label="運営会社" value={project.operator_name || ''} onSave={v => updateProject({ operator_name: v || null })} />
        <Field label="住所" value={project.address || ''} onSave={v => updateProject({ address: v || null })} />
        <Field label="室数" value={project.room_count ? String(project.room_count) : ''} type="number" suffix="室"
          onSave={v => updateProject({ room_count: Number(v) || 0 })} />
        {kind !== 'preopen' && (
          <Field label="表示する期間（1ヶ月目から）" value={String(months)} type="number" suffix="ヶ月"
            onSave={v => {
              const m = Math.round(Number(v))
              if (!Number.isFinite(m) || m < 1 || m > 60) { alert('表示する期間は、1〜60ヶ月で入力してください'); return }
              if (m !== months) changeMonths(m)
            }} />
        )}
        {kind === 'zero' ? (
          <>
          <div className="grid gap-1">
            <span className="text-[12px] text-slate-500">OPEN予定（ゼロ工程）</span>
            <select
              value={openWeekNow == null ? '' : String(openWeekNow)}
              onChange={e => saveOpenWeek(e.target.value === '' ? null : Number(e.target.value))}
              className="border border-slate-200 rounded-md px-2 py-1.5 text-[13.5px] bg-white"
            >
              <option value="">未設定</option>
              {Array.from({ length: zeroColCount }, (_, i) => <option key={i} value={i}>{zeroWeekLabel(i)}</option>)}
            </select>
          </div>
          <OpenLabelField key={activeSchedule?.id ?? kind} label={openLabelNow} ready={openLabelReady} onSave={saveOpenLabel} />
          </>
        ) : kind === 'rough' ? (
          <>
            <Field key={`base-${activeSchedule?.id ?? 'rough'}`} label="1ヶ月目の開始日（基準日）" value={baseYmd || ''} type="date" onSave={v => saveBaseDate(v || null)} />
            <div className="grid gap-1">
              <span className="text-[12px] text-slate-500">OPEN予定（概算）</span>
              <div className="flex items-center gap-1.5">
                <select
                  value={openWeekNow == null ? '' : String(openWeekNow)}
                  onChange={e => saveOpenWeek(e.target.value === '' ? null : Number(e.target.value))}
                  className="border border-slate-200 rounded-md px-2 py-1.5 text-[13.5px] bg-white"
                >
                  <option value="">未設定</option>
                  {Array.from({ length: roughColCount }, (_, i) => (
                    <option key={i} value={i}>{weekLabel(i)} の週</option>
                  ))}
                </select>
              </div>
            </div>
            <OpenLabelField key={activeSchedule?.id ?? kind} label={openLabelNow} ready={openLabelReady} onSave={saveOpenLabel} />
          </>
        ) : (
          <>
            <Field label="基準OPEN日" value={project.open_date || ''} type="date" onSave={v => updateProject({ open_date: v || null })} />
            <Field label="表示開始日" value={toYmd(previewStart)} type="date" onSave={v => updateProject({ preopen_start_date: v || null })} />
          </>
        )}
      </div>

      <p className="text-[12.5px] text-slate-500 mb-2 print:hidden">
        空いているマスをドラッグすると新しいバーを作成、バーは、1回クリックで選択（Shiftを押しながらクリックで複数選択。選んだバーは、1つを掴んで横にドラッグすると、まとめて動きます。⌘Cでコピー、Deleteで削除）、ダブルクリックで内容を編集、横にドラッグで日付の移動・両端でリサイズ、上下にドラッグで行の入れ替えができます。空きマスから縦（別の行）へドラッグ、または⌘／Ctrlを押しながらドラッグすると、囲んだバーをまとめて選択できます。空きマスは、1回クリックして選んで⌘Vで貼り付け、ダブルクリックで新しいバーを作成、ドラッグでも作成できます。Alt(Option)キーを押しながらドラッグすると複製できます。左の工程名をクリックすると行を編集、左端の「⋮⋮」を掴んで上下にドラッグすると行を並べ替えできます。
        {kind === 'zero'
          ? 'ゼロ工程表は日付・祝日を考慮しません（1ヶ月＝4週）。設定した期間（初期値12ヶ月）の工期の目安を、週単位で組みます。'
          : kind === 'rough'
          ? '1列＝カレンダーの1週間（日曜始まり。「1週 (9/27)」は、その月の1週目で、日曜の開始日が9/27という意味）です。黄色はGW・お盆・シルバーウィーク・年末年始の日付どおりの範囲で、列にマウスを乗せると日付が出ます。'
          : '黄色い列はGW・お盆・シルバーウィーク・年末年始です。'}
      </p>

      {kindTasks.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-12 text-center">
          <p className="text-[14px] text-slate-500 mb-4">
            {templates[kind]
              ? `${kindLabel[kind]}がまだありません。保存してある雛形${templates[kind]!.source_project_name ? `（「${templates[kind]!.source_project_name}」の内容）` : ''}から始められます。`
              : kind === 'preopen'
                ? 'OPEN前スケジュールがまだありません。準備タスクの雛形（14項目）から始められます。'
                : `${kindLabel[kind]}がまだありません。標準の雛形（14工程）から始められます。`}
          </p>
          <div className="flex justify-center gap-2">
            <button onClick={seedTemplate} disabled={busy || !!setupError} className="px-4 py-2 rounded-lg bg-blue-600 text-white text-[14px] font-medium disabled:opacity-50">雛形を読み込む</button>
            <button onClick={() => setTaskEdit('new')} disabled={!!setupError} className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-[14px] text-slate-700 disabled:opacity-50">空から作る</button>
          </div>
        </div>
      ) : (
        <>
          <Gantt
            leftCols={leftCols}
            rows={rows}
            cols={gantt.cols}
            groups={gantt.groups}
            bars={gantt.ganttBars}
            minCw={Math.round(gantt.baseCw * ZOOM[zoom])}
            onBarChange={changeBar}
            onBarClick={(id, additive) => { setSelBarIds(prev => additive ? (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]) : [id]); setSelCell(null) }}
            onBarOpen={openBarEditById}
            onBarsMove={moveBars}
            selectedBarIds={selBarIds}
            selectedCell={selCell}
            onSelectCell={(rowId, col) => { setSelCell({ rowId, col }); setSelBarIds([]) }}
            onSelectBars={ids => { setSelBarIds(ids); setSelCell(null) }}
            onBarCopy={duplicateBar}
            onCreate={(taskId, start, len) => setBarEdit({ mode: 'new', taskId, start, len })}
            onRowClick={taskId => setTaskEdit(kindTasks.find(t => t.id === taskId) || null)}
            onReorder={reorderTask}
            bands={bands.map(b => ({ ...b, fill: bandFill(b.color) }))}
            bandMode={bandMode && kind !== 'preopen'}
            onBandSelect={kind === 'preopen' ? undefined : (start, len) => {
              if (!bandsReady) { alert('範囲の塗りつぶしを使うには、SQLパッチ025（supabase-pj-budget-patch-025.sql）を実行してください'); return }
              setBandEdit({ isNew: true, band: { id: crypto.randomUUID(), start, len, label: '', color: 'cyan' } })
            }}
            onRowDelete={taskId => {
              const t = kindTasks.find(x => x.id === taskId)
              if (t && confirm(`「${t.name}」の行とバーをすべて削除します。よろしいですか？（⌘Zで元に戻せます）`)) deleteTask(taskId)
            }}
          />
          {kind !== 'preopen' && bands.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[12.5px] text-slate-500 print:hidden">
              <span>塗りつぶし</span>
              {bands.map(b => (
                <button key={b.id} onClick={() => setBandEdit({ band: b, isNew: false })} title="クリックで編集・削除"
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-slate-200 bg-white text-slate-700 hover:border-slate-400">
                  <span className="w-3 h-3 rounded-sm border border-slate-300" style={{ background: bandFill(b.color) }} />
                  {b.label || '（文字なし）'}<span className="text-slate-400">{(kind === 'zero' ? zeroWeekLabel : weekLabel)(b.start)}〜 {b.len}週</span>
                </button>
              ))}
            </div>
          )}
          <div className="mt-3 flex items-center justify-between print:hidden">
            <div className="flex items-center gap-2">
              <button onClick={() => setTaskEdit('new')} className="text-[13.5px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50">＋ 工程を追加</button>
              {kind !== 'preopen' && (
                <button
                  onClick={() => setBandMode(v => !v)}
                  title="ONにして、表の週をドラッグすると、その週を上から下まで塗りつぶして、縦文字を入れられます（Shiftを押しながらドラッグでも同じ）"
                  className={`text-[13px] px-3 py-2 rounded-lg border ${bandMode ? 'bg-cyan-100 border-cyan-400 text-cyan-900 font-medium' : 'bg-white border-slate-200 text-slate-500 hover:text-slate-800 hover:bg-slate-50'}`}
                >
                  ▮ 塗りつぶしモード{bandMode ? '：ON' : ''}
                </button>
              )}
              <button
                onClick={saveAsTemplate} disabled={busy}
                title={templates[kind] ? `今の雛形：「${templates[kind]!.source_project_name ?? '不明'}」の内容` : '標準の雛形を使っています'}
                className="text-[13px] px-3 py-2 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                雛形として保存
              </button>
            </div>
            <div className="hidden sm:flex items-center gap-3 text-[12px] text-slate-500">
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-amber-200" />大型連休</span>
              {Object.entries(BAR_COLORS).map(([k, c]) => (
                <span key={k} className="flex items-center gap-1"><span className={`w-3 h-3 rounded-sm ${c.swatch}`} />{c.label}</span>
              ))}
            </div>
          </div>
        </>
      )}

      {kind !== 'preopen' && (
        <div className="mt-6">
          <div className="text-[13px] font-semibold text-slate-600 mb-1.5">備考欄</div>
          <NotesField key={activeSchedule?.id ?? kind} value={notes} onSave={saveNotes} />
        </div>
      )}

      </div>

      {notice && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 max-w-[90vw] bg-slate-800 text-white text-[13px] px-4 py-2.5 rounded-lg shadow-lg print:hidden">{notice}</div>
      )}
      {schedDialog && (
        <ScheduleDialog
          mode={schedDialog}
          otherKindLabel={kind === 'rough' ? kindLabel.zero : kindLabel.rough}
          activeName={activeSchedule?.name ?? ''}
          hasActive={!!activeSchedule}
          currentProjectId={id}
          busy={busy}
          onClose={() => setSchedDialog(null)}
          onSubmit={async v => {
            setSchedDialog(null)
            if (schedDialog === 'add') await createSchedule(v.name, v.copy)
            else if (schedDialog === 'rename') await renameSchedule(v.name)
            else if (schedDialog === 'copyKind') await copyToOtherKind(v.name)
            else await copyToProject(v.targetId, v.name)
          }}
        />
      )}
      {kind === 'rough' && schedulesReady && activeSchedule && (
        <ScheduleActuals project={{ ...project, schedule_base_date: baseYmd }} schedule={activeSchedule} tasks={kindTasks} bars={kindBars} />
      )}
      {bandEdit && (
        <BandDialog
          key={bandEdit.band.id}
          edit={bandEdit}
          weekLabel={kind === 'zero' ? zeroWeekLabel : weekLabel}
          weekCount={kind === 'zero' ? zeroColCount : roughColCount}
          onClose={() => setBandEdit(null)}
          onSave={async v => {
            const next = bandEdit.isNew ? [...bands, v] : bands.map(b => (b.id === v.id ? v : b))
            setBandEdit(null)
            await saveBands(next)
          }}
          onDelete={bandEdit.isNew ? undefined : async () => { const id = bandEdit.band.id; setBandEdit(null); await saveBands(bands.filter(b => b.id !== id)) }}
        />
      )}
      {barEdit && (
        <BarDialog
          key={barEdit.mode === 'edit' ? barEdit.bar.id : `new-${barEdit.taskId}-${barEdit.start}`}
          kind={kind}
          weekLabel={kind === 'zero' ? zeroWeekLabel : weekLabel}
          weekCount={kind === 'zero' ? zeroColCount : roughColCount}
          edit={barEdit}
          task={kindTasks.find(t => t.id === (barEdit.mode === 'edit' ? barEdit.bar.task_id : barEdit.taskId))}
          previewStart={previewStart}
          busy={busy}
          onClose={() => setBarEdit(null)}
          onSave={v => saveBar(barEdit, v)}
          onDelete={barEdit.mode === 'edit' ? () => deleteBar(barEdit.bar.id) : undefined}
          onDuplicate={barEdit.mode === 'edit' ? () => { const b = barEdit.bar; setBarEdit(null); duplicateBar(b.id) } : undefined}
        />
      )}
      {taskEdit && (
        <TaskDialog
          key={taskEdit === 'new' ? 'new' : taskEdit.id}
          kind={kind}
          task={taskEdit}
          index={taskEdit === 'new' ? -1 : kindTasks.findIndex(t => t.id === taskEdit.id)}
          total={kindTasks.length}
          busy={busy}
          onClose={() => setTaskEdit(null)}
          onSave={v => saveTask(taskEdit, v)}
          onDelete={taskEdit === 'new' ? undefined : () => { if (confirm(`「${taskEdit.name}」の行とバーをすべて削除します。よろしいですか？`)) deleteTask(taskEdit.id) }}
          onMove={taskEdit === 'new' ? undefined : dir => moveTask(taskEdit.id, dir)}
          onDuplicate={taskEdit === 'new' ? undefined : () => duplicateTask(taskEdit)}
          onAddBar={taskEdit === 'new' ? undefined : () => {
            setTaskEdit(null)
            setBarEdit({ mode: 'new', taskId: taskEdit.id, start: 0, len: kind !== 'preopen' ? 4 : 1 })
          }}
        />
      )}
    </Shell>
  )
}

function ScheduleDialog({
  mode, otherKindLabel, activeName, hasActive, currentProjectId, busy, onClose, onSubmit,
}: {
  mode: 'add' | 'rename' | 'copyTo' | 'copyKind'; otherKindLabel: string; activeName: string; hasActive: boolean; currentProjectId: string; busy: boolean
  onClose: () => void
  onSubmit: (v: { name: string; copy: boolean; targetId: string }) => void
}) {
  const [name, setName] = useState(mode === 'add' ? '' : activeName)
  const [copy, setCopy] = useState(hasActive)
  const [targetId, setTargetId] = useState('')
  const [projectOptions, setProjectOptions] = useState<Array<{ id: string; name: string }>>([])

  useEffect(() => {
    if (mode !== 'copyTo') return
    // 期がある案件は「案件名 2期」と並べて出し、どの期にコピーするか選べるようにする
    supabase.from('pjb_projects').select('id, name, period_no, period_label').order('created_at', { ascending: false }).then(({ data }) => {
      const rows = (data || []) as Array<{ id: string; name: string; period_no: number | null; period_label: string | null }>
      const opts = rows.map(r => ({ id: r.id, name: periodName(r.name, periodLabelOf(r)), base: r.name, no: r.period_no ?? 0 }))
      // 同じ案件の期が続けて並ぶよう、案件名ごとにまとめて期の順に並べる（案件の並びは新しい順のまま）
      const order = new Map<string, number>()
      opts.forEach(o => { if (!order.has(o.base)) order.set(o.base, order.size) })
      opts.sort((a, b) => order.get(a.base)! - order.get(b.base)! || a.no - b.no)
      setProjectOptions(opts.map(o => ({ id: o.id, name: o.name })))
    })
  }, [mode])

  const title = mode === 'add' ? '版を追加' : mode === 'rename' ? '版の名前を変更' : mode === 'copyKind' ? `${otherKindLabel}にコピー` : '別の案件にコピー'
  const canSubmit = name.trim() !== '' && (mode !== 'copyTo' || targetId !== '')

  return (
    <Modal title={title} onClose={onClose}>
      <div className="grid gap-3">
        <label className="grid gap-1">
          <span className="text-[13px] text-slate-500">{mode === 'copyTo' || mode === 'copyKind' ? 'コピー先での版の名前' : '版の名前'}</span>
          <input value={name} onChange={e => setName(e.target.value)} autoFocus placeholder="例）社内用 / 投資家用"
            className="border border-slate-200 rounded-lg px-3 py-2 text-[15px]" />
        </label>
        {mode === 'add' && hasActive && (
          <div className="grid gap-1.5 text-[14px]">
            <label className="flex items-center gap-2"><input type="radio" checked={copy} onChange={() => setCopy(true)} />今の版（{activeName}）をコピーして作る</label>
            <label className="flex items-center gap-2"><input type="radio" checked={!copy} onChange={() => setCopy(false)} />空の版として作る</label>
          </div>
        )}
        {mode === 'copyKind' && (
          <p className="text-[12.5px] text-slate-500 leading-relaxed">この案件の{otherKindLabel}に、新しい版として追加されます（元の版は、そのまま残ります）。ゼロ工程表は1ヶ月＝4週、概算は暦の週なので、バーの位置は月ごとに合わせて換算します。OPEN予定の週は、コピー先が未設定のときだけ入ります。</p>
        )}
        {mode === 'copyTo' && (
          <label className="grid gap-1">
            <span className="text-[13px] text-slate-500">コピー先の案件</span>
            <select value={targetId} onChange={e => setTargetId(e.target.value)} className="border border-slate-200 rounded-lg px-2 py-2 text-[15px] bg-white">
              <option value="">選択してください</option>
              {projectOptions.map(p => <option key={p.id} value={p.id}>{p.name}{p.id === currentProjectId ? '（この案件）' : ''}</option>)}
            </select>
            <span className="text-[12px] text-slate-400">コピー先の案件に、新しい版として追加されます（元の版は、そのまま残ります）。</span>
          </label>
        )}
      </div>
      <div className="flex gap-2 mt-5">
        <button onClick={onClose} className="flex-1 py-2.5 rounded-lg border border-slate-200 text-[14px] text-slate-600">キャンセル</button>
        <button onClick={() => canSubmit && onSubmit({ name: name.trim(), copy: mode === 'add' ? copy : false, targetId })} disabled={busy || !canSubmit}
          className="flex-1 py-2.5 rounded-lg bg-blue-600 text-white text-[14px] font-medium disabled:opacity-50">
          {mode === 'copyTo' || mode === 'copyKind' ? 'コピーする' : mode === 'rename' ? '変更する' : '追加する'}
        </button>
      </div>
    </Modal>
  )
}

// OPEN予定の列に出す文言。候補から選ぶか、「自由入力」で好きな文言にできる（空＝OPEN）
function OpenLabelField({ label, ready, onSave }: { label: string | null | undefined; ready: boolean; onSave: (v: string | null) => void }) {
  const current = (label || '').trim()
  const isPreset = current === '' || OPEN_LABEL_PRESETS.includes(current)
  const [custom, setCustom] = useState(!isPreset)
  // パッチ023（列の追加）がまだのときは、案内だけ出す
  if (!ready) {
    return (
      <div className="grid gap-1">
        <span className="text-[12px] text-slate-500">OPENの列に出す文言</span>
        <span className="text-[12px] text-amber-700">選べるようにするには、supabase-pj-budget-patch-023.sql を実行してください</span>
      </div>
    )
  }
  const selectValue = custom ? '__custom' : current || 'OPEN'
  return (
    <div className="grid gap-1">
      <span className="text-[12px] text-slate-500">OPENの列に出す文言</span>
      <div className="flex items-center gap-1.5">
        <select
          value={selectValue}
          onChange={e => {
            const v = e.target.value
            if (v === '__custom') { setCustom(true); return }
            setCustom(false)
            onSave(v === 'OPEN' ? null : v)
          }}
          className="border border-slate-200 rounded-md px-2 py-1.5 text-[13.5px] bg-white"
        >
          {OPEN_LABEL_PRESETS.map(l => <option key={l} value={l}>{l}</option>)}
          <option value="__custom">自由入力…</option>
        </select>
        {custom && (
          <input
            defaultValue={isPreset ? '' : current}
            maxLength={10}
            placeholder="例）FC内覧"
            onBlur={e => { const v = e.target.value.trim(); if (v !== current) onSave(v || null) }}
            onKeyDown={e => { if (isCommitEnter(e)) (e.target as HTMLInputElement).blur() }}
            className="w-full min-w-0 border border-slate-200 rounded-md px-2 py-1.5 text-[13.5px] bg-white"
          />
        )}
      </div>
    </div>
  )
}

function Field({
  label, value, onSave, type = 'text', suffix,
}: { label: string; value: string; onSave: (v: string) => void; type?: string; suffix?: string }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => { setDraft(value) }, [value])
  return (
    <label className="grid gap-1">
      <span className="text-[12px] text-slate-500">{label}</span>
      <span className="flex items-center gap-1.5">
        <input
          type={type}
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onBlur={() => { if (draft !== value) onSave(draft) }}
          onKeyDown={e => { if (isCommitEnter(e)) (e.target as HTMLInputElement).blur() }}
          placeholder="未設定"
          className="w-full border border-slate-200 rounded-md px-2 py-1.5 text-[13.5px] bg-white"
        />
        {suffix && <span className="text-slate-500">{suffix}</span>}
      </span>
    </label>
  )
}

function NotesField({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => { setDraft(value) }, [value])
  // 行数に合わせて、縦の長さを自動で伸ばす（画面の幅が変わったときも合わせ直す）
  const ref = useRef<HTMLTextAreaElement>(null)
  const fit = useCallback(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + 2}px`
  }, [])
  useEffect(() => { fit() }, [draft, fit])
  useEffect(() => {
    const box = ref.current?.parentElement
    if (!box) return
    const ro = new ResizeObserver(fit)
    ro.observe(box)
    return () => ro.disconnect()
  }, [fit])
  return (
    <textarea
      ref={ref}
      value={draft}
      onChange={e => setDraft(e.target.value)}
      onBlur={() => { if (draft !== value) onSave(draft) }}
      rows={3}
      className="w-full border border-slate-200 rounded-xl px-3 py-2.5 text-[13.5px] bg-white leading-relaxed resize-none overflow-hidden"
    />
  )
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center print:hidden">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div className="relative w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl p-5 max-h-[90vh] overflow-y-auto">
        <div className="text-[16px] font-semibold text-slate-900 mb-4">{title}</div>
        {children}
      </div>
    </div>
  )
}

function BarDialog({
  kind, weekLabel, weekCount, edit, task, previewStart, busy, onClose, onSave, onDelete, onDuplicate,
}: {
  kind: ScheduleKind; weekLabel: (i: number) => string; weekCount: number; edit: BarEdit; task: ScheduleTask | undefined; previewStart: Date; busy: boolean
  onClose: () => void
  onSave: (v: { label: string; color: string; start: number; len: number; startDate: string; endDate: string }) => void
  onDelete?: () => void
  onDuplicate?: () => void
}) {
  const initial = (() => {
    if (edit.mode === 'edit') {
      const b = edit.bar
      return { label: b.label, color: b.color, start: b.start_week ?? 0, len: b.length_weeks ?? 1, startDate: b.start_date || toYmd(previewStart), endDate: b.end_date || toYmd(previewStart) }
    }
    return {
      label: '', color: colorForCategory(task?.category || ''), start: edit.start, len: edit.len,
      startDate: toYmd(addDays(previewStart, edit.start)), endDate: toYmd(addDays(previewStart, edit.start + edit.len - 1)),
    }
  })()
  const [label, setLabel] = useState(stripDuration(initial.label))
  const [color, setColor] = useState(initial.color)
  const [startWeek, setStartWeek] = useState(initial.start)
  const [len, setLen] = useState(String(initial.len))
  const [startDate, setStartDate] = useState(initial.startDate)
  const [endDate, setEndDate] = useState(initial.endDate)

  const submit = () => {
    const l = Math.max(1, Number(len) || 1)
    onSave({
      label: stripDuration(label.trim()), color, start: startWeek, len: l, startDate, endDate,
    })
  }

  return (
    <Modal title={`${task?.name || ''}｜バー${edit.mode === 'new' ? 'を追加' : 'の編集'}`} onClose={onClose}>
      <div className="grid gap-3">
        <label className="grid gap-1">
          <span className="text-[13px] text-slate-500">表示する内容（期間は自動で後ろに付きます）</span>
          <input value={label} onChange={e => setLabel(e.target.value)} placeholder="例）解体工事（→ 解体工事：1ヶ月 と表示）" className="border border-slate-200 rounded-lg px-3 py-2 text-[15px]" />
        </label>

        {kind !== 'preopen' ? (
          <div className="grid grid-cols-[1fr_6.5rem] gap-2">
            <label className="grid gap-1">
              <span className="text-[13px] text-slate-500">{kind === 'zero' ? '開始（月・週）' : '開始（週の開始日〜終了日）'}</span>
              <select value={startWeek} onChange={e => setStartWeek(Number(e.target.value))} className="border border-slate-200 rounded-lg px-2 py-2 text-[15px] bg-white">
                {Array.from({ length: weekCount }, (_, i) => <option key={i} value={i}>{weekLabel(i)}</option>)}
              </select>
            </label>
            <label className="grid gap-1">
              <span className="text-[13px] text-slate-500">期間（週）</span>
              <input type="number" min={1} value={len} onChange={e => setLen(e.target.value)} className="border border-slate-200 rounded-lg px-3 py-2 text-[15px]" />
            </label>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1">
              <span className="text-[13px] text-slate-500">開始日</span>
              <input type="date" value={startDate} onChange={e => { setStartDate(e.target.value); if (endDate < e.target.value) setEndDate(e.target.value) }} className="border border-slate-200 rounded-lg px-3 py-2 text-[15px]" />
            </label>
            <label className="grid gap-1">
              <span className="text-[13px] text-slate-500">終了日</span>
              <input type="date" value={endDate} min={startDate} onChange={e => setEndDate(e.target.value)} className="border border-slate-200 rounded-lg px-3 py-2 text-[15px]" />
            </label>
          </div>
        )}
        {kind !== 'preopen' && <p className="text-[12px] text-slate-400 -mt-1">{kind === 'zero' ? '期間は週数で入力します（1ヶ月＝4週。例：1.5ヶ月＝6週、5ヶ月＝20週）' : '期間は週数で入力します（目安：1ヶ月＝4〜5週、1.5ヶ月＝6〜7週）'}</p>}

        <div className="grid gap-1">
          <span className="text-[13px] text-slate-500">色</span>
          <div className="flex flex-wrap gap-2">
            {Object.entries(BAR_COLORS).map(([k, c]) => (
              <button key={k} type="button" onClick={() => setColor(k)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[12.5px] ${color === k ? 'border-blue-600 ring-1 ring-blue-600' : 'border-slate-200'}`}>
                <span className={`w-3.5 h-3.5 rounded-sm ${c.swatch}`} />{c.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="flex gap-2 mt-5">
        {onDelete && <button onClick={onDelete} disabled={busy} className="px-3 py-2.5 rounded-lg border border-rose-200 text-rose-600 text-[14px]">削除</button>}
        {onDuplicate && <button onClick={onDuplicate} disabled={busy} className="px-3 py-2.5 rounded-lg border border-slate-200 text-slate-700 text-[14px]">複製</button>}
        <button onClick={onClose} className="flex-1 py-2.5 rounded-lg border border-slate-200 text-[14px] text-slate-600">キャンセル</button>
        <button onClick={submit} disabled={busy} className="flex-1 py-2.5 rounded-lg bg-blue-600 text-white text-[14px] font-medium disabled:opacity-50">保存</button>
      </div>
    </Modal>
  )
}

// 範囲の塗りつぶし：文言・色・範囲を決める
function BandDialog({
  edit, weekLabel, weekCount, onClose, onSave, onDelete,
}: {
  edit: { band: ScheduleBand; isNew: boolean }; weekLabel: (i: number) => string; weekCount: number
  onClose: () => void
  onSave: (v: ScheduleBand) => void
  onDelete?: () => void
}) {
  const [label, setLabel] = useState(edit.band.label)
  const [color, setColor] = useState(edit.band.color)
  const [start, setStart] = useState(edit.band.start)
  const [len, setLen] = useState(String(edit.band.len))
  const l = Math.min(Math.max(1, Math.round(Number(len)) || 1), Math.max(1, weekCount - start))
  return (
    <Modal title={edit.isNew ? '範囲を塗りつぶす' : '塗りつぶしの編集'} onClose={onClose}>
      <div className="grid gap-3">
        <label className="grid gap-1">
          <span className="text-[13px] text-slate-500">縦に入れる文字（空のままだと、色だけ塗ります）</span>
          <input value={label} onChange={e => setLabel(e.target.value)} autoFocus maxLength={12} placeholder="例）工事中断・テナント工事・OPEN" className="border border-slate-200 rounded-lg px-3 py-2 text-[15px]" />
        </label>
        <div className="grid grid-cols-[1fr_6.5rem] gap-2">
          <label className="grid gap-1">
            <span className="text-[13px] text-slate-500">開始</span>
            <select value={start} onChange={e => setStart(Number(e.target.value))} className="border border-slate-200 rounded-lg px-2 py-2 text-[15px] bg-white">
              {Array.from({ length: weekCount }, (_, i) => <option key={i} value={i}>{weekLabel(i)}</option>)}
            </select>
          </label>
          <label className="grid gap-1">
            <span className="text-[13px] text-slate-500">期間（週）</span>
            <input type="number" min={1} value={len} onChange={e => setLen(e.target.value)} className="border border-slate-200 rounded-lg px-3 py-2 text-[15px]" />
          </label>
        </div>
        <div className="grid gap-1">
          <span className="text-[13px] text-slate-500">色</span>
          <div className="flex flex-wrap gap-2">
            {Object.entries(BAND_COLORS).map(([k, c]) => (
              <button key={k} type="button" onClick={() => setColor(k)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[12.5px] ${color === k ? 'border-blue-600 ring-1 ring-blue-600' : 'border-slate-200'}`}>
                <span className="w-3.5 h-3.5 rounded-sm border border-slate-300" style={{ background: c.fill }} />{c.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="flex gap-2 mt-5">
        {onDelete && <button onClick={onDelete} className="px-3 py-2.5 rounded-lg border border-rose-200 text-rose-600 text-[14px]">削除</button>}
        <button onClick={onClose} className="flex-1 py-2.5 rounded-lg border border-slate-200 text-[14px] text-slate-600">キャンセル</button>
        <button onClick={() => onSave({ id: edit.band.id, start, len: l, label: label.trim(), color })} className="flex-1 py-2.5 rounded-lg bg-blue-600 text-white text-[14px] font-medium">保存</button>
      </div>
    </Modal>
  )
}

function TaskDialog({
  kind, task, index, total, busy, onClose, onSave, onDelete, onMove, onAddBar, onDuplicate,
}: {
  kind: ScheduleKind; task: ScheduleTask | 'new'; index: number; total: number; busy: boolean
  onClose: () => void
  onSave: (v: { category: string; name: string; assignee: string }) => void
  onDelete?: () => void
  onMove?: (dir: -1 | 1) => void
  onAddBar?: () => void
  onDuplicate?: () => void
}) {
  const t = task === 'new' ? null : task
  const [category, setCategory] = useState(t?.category || '')
  const [name, setName] = useState(t?.name || '')
  const [assignee, setAssignee] = useState(t?.assignee || '')

  return (
    <Modal title={t ? '工程の編集' : '工程を追加'} onClose={onClose}>
      <div className="grid gap-3">
        <label className="grid gap-1">
          <span className="text-[13px] text-slate-500">{kind !== 'preopen' ? '工程' : 'タスク'}</span>
          <input value={name} onChange={e => setName(e.target.value)} className="border border-slate-200 rounded-lg px-3 py-2 text-[15px]" placeholder="例）解体工事" />
        </label>
        <label className="grid gap-1">
          <span className="text-[13px] text-slate-500">区分</span>
          <input list="pjb-sched-cats" value={category} onChange={e => setCategory(e.target.value)} className="border border-slate-200 rounded-lg px-3 py-2 text-[15px]" placeholder="選択または入力" />
          <datalist id="pjb-sched-cats">{CATEGORY_OPTIONS.map(c => <option key={c} value={c} />)}</datalist>
        </label>
        {kind === 'preopen' && (
          <label className="grid gap-1">
            <span className="text-[13px] text-slate-500">担当</span>
            <input value={assignee} onChange={e => setAssignee(e.target.value)} className="border border-slate-200 rounded-lg px-3 py-2 text-[15px]" placeholder="例）BNS / HSP / 施工店" />
          </label>
        )}
        {t && (
          <div className="flex flex-wrap gap-2">
            <button onClick={() => onMove?.(-1)} disabled={busy || index <= 0} className="px-3 py-1.5 rounded-lg border border-slate-200 text-[13px] disabled:opacity-40">↑ 上へ</button>
            <button onClick={() => onMove?.(1)} disabled={busy || index >= total - 1} className="px-3 py-1.5 rounded-lg border border-slate-200 text-[13px] disabled:opacity-40">↓ 下へ</button>
            <button onClick={onAddBar} className="px-3 py-1.5 rounded-lg border border-blue-200 text-blue-700 text-[13px]">＋ この行にバーを追加</button>
            <button onClick={onDuplicate} disabled={busy} className="px-3 py-1.5 rounded-lg border border-slate-200 text-[13px] disabled:opacity-40">この行を複製</button>
          </div>
        )}
      </div>
      <div className="flex gap-2 mt-5">
        {onDelete && <button onClick={onDelete} disabled={busy} className="px-3 py-2.5 rounded-lg border border-rose-200 text-rose-600 text-[14px]">削除</button>}
        <button onClick={onClose} className="flex-1 py-2.5 rounded-lg border border-slate-200 text-[14px] text-slate-600">キャンセル</button>
        <button onClick={() => name.trim() && onSave({ category: category.trim(), name: name.trim(), assignee: assignee.trim() })} disabled={busy || !name.trim()}
          className="flex-1 py-2.5 rounded-lg bg-blue-600 text-white text-[14px] font-medium disabled:opacity-50">保存</button>
      </div>
    </Modal>
  )
}
