'use client'

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { fetchAll } from './fetchAll'
import { addDays, diffDays, parseYmd, roughFirstWeekStart, roughWeekStart } from './schedule'
import type { Project, ScheduleSet } from './types'

// 全体会議（毎週水曜）。建設事業部の定例（火曜）には、最新の情報にしておく。
export const PHASES = ['企画・設計', '見積・契約', '工事', '検査・OPEN準備', 'OPEN済・是正'] as const
export const HEALTHS = ['順調', '注意', '遅れ'] as const
export const MEETING_MODES = [['', '自動'], ['on', 'いつも追う'], ['off', '追わない']] as const
// 区分：発生済みの問題／将来リスク／ペンディング。（「リスク」は、区分を分ける前に登録したもの）
export const RISK_KINDS = ['発生済み', '将来リスク', 'ペンディング'] as const
export const RISK_STATUSES = ['未対応', '対応中', '回答待ち', '判断待ち', '解決', 'クローズ'] as const
export const SEVERITIES = ['S', 'A', 'B', 'C'] as const
export const SEVERITY_NOTE: Record<string, string> = {
  S: '開業・予算に重大。すぐ判断が必要',
  A: '重大化のおそれ。早めに対応',
  B: '通常の管理',
  C: '軽微。見守り',
}
export const RISK_CATEGORIES = ['設計', '施工', '行政・法規', '予算・契約', '調達・納期', '運営・OPEN準備', 'その他'] as const
export const TARGET_MARGIN = 0.05   // BNS利益率の目標（5%）
export const STALE_DAYS = 14   // これ以上、進展がないと「長期間進展なし」
export const isClosedStatus = (s: string) => s === '解決' || s === 'クローズ'
export const riskIsMajor = (r: Risk) => !isClosedStatus(r.status) && (r.severity === 'S' || r.severity === 'A')
export const riskIsOverdue = (r: Risk, today: string) => !isClosedStatus(r.status) && !!r.due_date && r.due_date < today
export const riskNeedsDecision = (r: Risk) => !isClosedStatus(r.status) && (!!r.decision_needed?.trim() || r.status === '判断待ち')
export const isPendingKind = (k: string) => k === 'ペンディング'
export const riskKindLabel = (k: string) => (k === 'リスク' ? 'リスク（区分未選択）' : k)
export const severityRank = (s: string) => { const i = (SEVERITIES as readonly string[]).indexOf(s); return i < 0 ? 4 : i }   // S=0 … 未評価=4
export type Phase = typeof PHASES[number]
export type Health = typeof HEALTHS[number]

export type StatusUpdate = { id: string; project_id: string; phase: string; health: string; body: string; author: string; created_at: string; next_action?: string }
export type Risk = {
  id: string; project_id: string; kind: string; title: string; detail: string; owner: string; due_date: string | null; status: string; created_at: string; resolved_at: string | null
  // パッチ037で増えた項目（実行前は、ありません）
  severity?: string; category?: string; current_state?: string; impact?: string; response_policy?: string; next_action?: string
  decision_needed?: string; decision_owner?: string; affects_open?: boolean; registered_on?: string | null; last_progress_at?: string | null
}
export type Meeting = { id: string; held_on: string; started_at: string; closed_at: string | null; started_by: string; note: string }   // snapshot は重いので、一覧では読まない
export type Decision = { id: string; meeting_id: string | null; project_id: string | null; risk_id: string | null; decision: string; owner: string; due_date: string | null; done: boolean; done_at: string | null; author: string; created_at: string }
export type RiskLog = { id: string; risk_id: string; logged_at: string; author: string; entry_type: string; body: string; before_value: string; after_value: string }

export const phaseIndex = (p: string | null | undefined) => PHASES.indexOf((p ?? '') as Phase)

// 更新の締め切りは、火曜の定例。週の区切りは、水曜の会議が終わった18時。
// 区切りより後に更新があれば「今週は更新済み」。水曜の会議の最中は、火曜までの更新が最新として扱われる
export function cycleStart(now: Date = new Date()): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18, 0, 0)
  const back = (d.getDay() - 3 + 7) % 7   // 直近の水曜日まで戻る
  d.setDate(d.getDate() - back)
  if (d > now) d.setDate(d.getDate() - 7)  // 水曜の18時より前なら、前の週の水曜
  return d
}
export type Freshness = 'fresh' | 'due' | 'stale' | 'none'
// fresh：今週は更新済み／due：まだ（月・火・水＝締め切りが近い）／stale：まだ（木〜日）／none：一度も更新がない
export function freshnessOf(lastAt: string | null, now: Date = new Date()): Freshness {
  if (!lastAt) return 'none'
  if (new Date(lastAt) >= cycleStart(now)) return 'fresh'
  const wd = now.getDay()
  return wd === 1 || wd === 2 || wd === 3 ? 'due' : 'stale'
}

// 「いつ更新したか」：案件の更新の保存日と、リスク・ペンディングの更新（ネクストの入力など）の、新しい方
export function lastActivityAt(updateAt: string | null, risks: Array<Pick<Risk, 'last_progress_at' | 'created_at'>>): string | null {
  const all = [updateAt, ...risks.map(r => r.last_progress_at ?? r.created_at)].filter((x): x is string => !!x)
  return all.length ? all.reduce((a, b) => (new Date(a) >= new Date(b) ? a : b)) : null
}

export function ageLabel(iso: string | null, now: Date = new Date()): string {
  if (!iso) return '未更新'
  const d = new Date(iso)
  const days = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000)
  return days <= 0 ? '今日' : days === 1 ? '昨日' : `${days}日前`
}

// OPEN予定：入居前スケジュールの基準OPEN日があればそれ、なければ概算スケジュールのOPEN週の初日（目安）
export function openDateOf(p: Pick<Project, 'open_date' | 'schedule_base_date' | 'schedule_open_week'>, openWeek?: number | null): { date: Date; approx: boolean } | null {
  if (p.open_date) return { date: parseYmd(p.open_date), approx: false }
  const w = openWeek ?? p.schedule_open_week
  if (p.schedule_base_date && w != null) return { date: roughWeekStart(parseYmd(p.schedule_base_date), w), approx: true }
  return null
}

// ---- フェーズの自動判定：確定した概算スケジュールの、今日の週の工程から決める ----
type SchedTask = { id: string; project_id: string; schedule_id?: string | null; category: string }
type SchedBar = { task_id: string; schedule_id?: string | null; start_week: number | null; length_weeks: number | null }
export type AutoPhase = { phase: Phase; scheduleName: string; viaOnly: boolean; openWeek: number | null }

// 工程の区分 → フェーズ。ここに無い区分（OPEN準備・搬入・運営など）は、工事が終わったあとの「検査・OPEN準備」として扱う
const PHASE_OF_CATEGORY: Record<string, number> = { '企画・設計': 0, '予算・契約': 1, '工事': 2, 'インフラ': 2, '検査': 3, '是正': 4 }
const LATE_CATEGORIES = new Set(['OPEN準備', '搬入', '運営', '撮影', '清掃', '営業', 'OPEN'])

export function autoPhaseOf(project: Project, sched: ScheduleSet, tasks: SchedTask[], bars: SchedBar[], now: Date = new Date()): { phase: Phase; openWeek: number | null } | null {
  if (!project.schedule_base_date) return null
  const idx = Math.floor(diffDays(roughFirstWeekStart(parseYmd(project.schedule_base_date)), new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 7)
  const openWeek = sched.open_week ?? project.schedule_open_week ?? null
  const mine = new Map(tasks.filter(t => t.schedule_id === sched.id).map(t => [t.id, t.category]))
  const spans: Array<{ cat: string; from: number; to: number }> = []
  for (const b of bars) {
    const cat = mine.get(b.task_id)
    if (!cat || b.start_week == null || b.length_weeks == null) continue
    spans.push({ cat, from: b.start_week, to: b.start_week + b.length_weeks - 1 })
  }
  if (spans.length === 0) return null
  if (openWeek != null && idx >= openWeek) return { phase: PHASES[4], openWeek }
  const levelOf = (cat: string) => PHASE_OF_CATEGORY[cat] ?? (LATE_CATEGORIES.has(cat) ? 3 : 0)
  const active = spans.filter(s => s.from <= idx && idx <= s.to)
  const coreActive = active.filter(s => s.cat in PHASE_OF_CATEGORY).map(s => PHASE_OF_CATEGORY[s.cat])
  let level: number
  if (coreActive.length) level = Math.max(...coreActive)           // 設計・契約・工事・検査が動いている週：そのうち、いちばん進んだもの
  else if (active.length) level = 3                                 // OPEN準備などだけが動いている週
  else {
    // どの工程も動いていない週：すでに始まった工程のうち、いちばん進んだもの（何も始まっていなければ、最初）
    const started = spans.filter(s => s.from <= idx)
    level = started.length ? Math.max(...started.map(s => levelOf(s.cat))) : 0
  }
  return { phase: PHASES[Math.min(level, 4)], openWeek }
}
// 案件の版（概算スケジュール）から、使う版を決めて自動フェーズを出す：確定した版。なければ、版が1つだけの案件はその版。
// 版が複数で確定の印がなければ、どれも選ばない（null）
export function autoPhaseFor(project: Project, mine: ScheduleSet[], tasks: SchedTask[], bars: SchedBar[], now: Date = new Date()): AutoPhase | null {
  const final = mine.find(x => x.is_final)
  const pick = final ?? (mine.length === 1 ? mine[0] : null)
  if (!pick) return null
  const r = autoPhaseOf(project, pick, tasks, bars, now)
  return r ? { phase: r.phase, scheduleName: pick.name, viaOnly: !final, openWeek: r.openWeek } : null
}
export const daysUntil = (d: Date, now: Date = new Date()) => diffDays(new Date(now.getFullYear(), now.getMonth(), now.getDate()), d)
export const fmtYmdJa = (d: Date) => `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
export { addDays }

export type MeetingData = {
  ready: boolean            // false＝パッチ034がまだ
  riskCols: boolean         // false＝パッチ037がまだ（リスクの新しい項目・対応履歴）
  phase2: boolean           // false＝パッチ038がまだ（当初OPEN日・ネクストアクション）
  phase3: boolean           // false＝パッチ039がまだ（会議・決定事項）
  meetings: Meeting[]       // 新しい順（snapshotは含まない）
  decisions: Decision[]     // 新しい順
  projects: Project[]
  updates: StatusUpdate[]   // 新しい順
  risks: Risk[]
  autoBy: Map<string, AutoPhase>   // 案件ID → 確定スケジュールから自動で決めたフェーズ
  schedBy: Map<string, { count: number; hasFinal: boolean }>   // 案件ID → 概算スケジュールの版の数と、確定の印の有無
}

export function useMeetingData() {
  const [data, setData] = useState<MeetingData>({ ready: true, riskCols: false, phase2: false, phase3: false, meetings: [], decisions: [], projects: [], updates: [], risks: [], autoBy: new Map(), schedBy: new Map() })
  const [loading, setLoading] = useState(true)

  const reload = useCallback(async () => {
    const [p, u, r, sc, tk, br, colProbe, logProbe, baseProbe, nextProbe, mt, dc] = await Promise.all([
      supabase.from('pjb_projects').select('*').order('name'),
      fetchAll(() => supabase.from('pjb_status_updates').select('*').order('created_at', { ascending: false })),
      fetchAll(() => supabase.from('pjb_risks').select('*').order('created_at', { ascending: false })),
      supabase.from('pjb_schedules').select('*').eq('kind', 'rough'),
      fetchAll(() => supabase.from('pjb_schedule_tasks').select('id, project_id, schedule_id, category').eq('kind', 'rough')),
      fetchAll(() => supabase.from('pjb_schedule_bars').select('id, task_id, schedule_id, start_week, length_weeks').eq('kind', 'rough')),
      supabase.from('pjb_risks').select('severity').limit(1),
      supabase.from('pjb_risk_logs').select('id').limit(1),
      supabase.from('pjb_projects').select('baseline_open_date').limit(1),
      supabase.from('pjb_status_updates').select('next_action').limit(1),
      supabase.from('pjb_meetings').select('id, held_on, started_at, closed_at, started_by, note').order('started_at', { ascending: false }).limit(80),
      fetchAll(() => supabase.from('pjb_meeting_decisions').select('*').order('created_at', { ascending: false })),
    ])
    const ready = !u.error && !r.error
    const projects = (p.data || []) as Project[]

    // 確定した版（なければ、版が1つだけの案件は、その版）から、フェーズを自動で決める
    const autoBy = new Map<string, AutoPhase>()
    const schedBy = new Map<string, { count: number; hasFinal: boolean }>()
    const scheds = (sc.data || []) as ScheduleSet[]
    const tasks = (tk.data || []) as SchedTask[]
    const bars = (br.data || []) as SchedBar[]
    for (const pr of projects) {
      const r2 = autoPhaseFor(pr, scheds.filter(x => x.project_id === pr.id), tasks.filter(t => t.project_id === pr.id), bars)
      if (r2) autoBy.set(pr.id, r2)
      const mine = scheds.filter(x => x.project_id === pr.id)
      schedBy.set(pr.id, { count: mine.length, hasFinal: mine.some(x => x.is_final) })
    }

    setData({
      ready, projects, autoBy, schedBy,
      riskCols: ready && !colProbe.error && !logProbe.error,
      phase2: ready && !baseProbe.error && !nextProbe.error,
      phase3: !mt.error && !dc.error,
      meetings: mt.error ? [] : (mt.data || []) as Meeting[],
      decisions: dc.error ? [] : (dc.data || []) as Decision[],
      updates: ready ? (u.data || []) as StatusUpdate[] : [],
      risks: ready ? (r.data || []) as Risk[] : [],
    })
    setLoading(false)
  }, [])

  useEffect(() => { reload() }, [reload])
  return { ...data, loading, reload }
}
