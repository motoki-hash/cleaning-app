'use client'

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { addDays, diffDays, parseYmd, roughWeekStart } from './schedule'
import type { Project } from './types'

// 全体会議（毎週水曜）。建設事業部の定例（火曜）には、最新の情報にしておく。
export const PHASES = ['企画・設計', '見積・契約', '工事', '検査・OPEN準備', 'OPEN済・是正'] as const
export const HEALTHS = ['順調', '注意', '遅れ'] as const
export const RISK_KINDS = ['リスク', 'ペンディング'] as const
export const RISK_STATUSES = ['対応中', '回答待ち', '解決'] as const
export type Phase = typeof PHASES[number]
export type Health = typeof HEALTHS[number]

export type StatusUpdate = { id: string; project_id: string; phase: string; health: string; body: string; author: string; created_at: string }
export type Risk = { id: string; project_id: string; kind: string; title: string; detail: string; owner: string; due_date: string | null; status: string; created_at: string; resolved_at: string | null }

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

export function ageLabel(iso: string | null, now: Date = new Date()): string {
  if (!iso) return '未更新'
  const d = new Date(iso)
  const days = Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000)
  return days <= 0 ? '今日' : days === 1 ? '昨日' : `${days}日前`
}

// OPEN予定：入居前スケジュールの基準OPEN日があればそれ、なければ概算スケジュールのOPEN週の初日（目安）
export function openDateOf(p: Pick<Project, 'open_date' | 'schedule_base_date' | 'schedule_open_week'>): { date: Date; approx: boolean } | null {
  if (p.open_date) return { date: parseYmd(p.open_date), approx: false }
  if (p.schedule_base_date && p.schedule_open_week != null) return { date: roughWeekStart(parseYmd(p.schedule_base_date), p.schedule_open_week), approx: true }
  return null
}
export const daysUntil = (d: Date, now: Date = new Date()) => diffDays(new Date(now.getFullYear(), now.getMonth(), now.getDate()), d)
export const fmtYmdJa = (d: Date) => `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
export { addDays }

export type MeetingData = {
  ready: boolean            // false＝パッチ034がまだ
  projects: Project[]
  updates: StatusUpdate[]   // 新しい順
  risks: Risk[]
}

export function useMeetingData() {
  const [data, setData] = useState<MeetingData>({ ready: true, projects: [], updates: [], risks: [] })
  const [loading, setLoading] = useState(true)

  const reload = useCallback(async () => {
    const [p, u, r] = await Promise.all([
      supabase.from('pjb_projects').select('*').neq('status', '完了').order('name'),
      supabase.from('pjb_status_updates').select('*').order('created_at', { ascending: false }).limit(3000),
      supabase.from('pjb_risks').select('*').order('created_at', { ascending: false }).limit(3000),
    ])
    const ready = !u.error && !r.error
    setData({
      ready,
      projects: (p.data || []) as Project[],
      updates: ready ? (u.data || []) as StatusUpdate[] : [],
      risks: ready ? (r.data || []) as Risk[] : [],
    })
    setLoading(false)
  }, [])

  useEffect(() => { reload() }, [reload])
  return { ...data, loading, reload }
}
