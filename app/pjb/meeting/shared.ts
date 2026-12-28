import { periodLabelOf, displayNameOf } from '@/lib/pjb/periods'
import { isPendingKind, type Freshness, type Risk, type StatusUpdate, type openDateOf } from '@/lib/pjb/meeting'
import type { Project } from '@/lib/pjb/types'

// 全体進捗の1行ぶんの情報（会議モード・スナップショットでも使う）
// 予算の差：総予算との差（実行費用 − PJ総予算。プラス＝上振れ）と、BNS利益率（目標5%）。予実管理の画面と同じ計算
export type Budget = { gap: number | null; gapRate: number | null; margin: number | null; noCost?: boolean }
export type Row = {
  p: Project; last: StatusUpdate | null; fresh: Freshness | 'na'; open: ReturnType<typeof openDateOf>; level: 0 | 1 | 2 | 3
  rc: number; pc: number; empty: boolean
  baseline: Date | null; diff: number | null   // 当初OPEN日／最新の見込みとの差（日。プラス＝遅れ）
  byMonth: boolean; delivery: string | null    // Setup Office：OPEN日は使わず、売上月を納品月として扱う
  budget: Budget; budgetBad: boolean
  top: Risk | null; moreRisks: number; nextAction: string
  activityAt: string | null   // 案件の更新・リスクの更新のうち、新しい方の日時
  riskNexts: { id: string; kindLabel: string; title: string; text: string }[]; updNext: string   // 一覧に出す「次の一手」の出どころ別（リスク／案件の更新）
  affectsOpen: boolean; overdue: boolean; major: boolean; decision: boolean
}

// 納品月（売上月）の表示。d は 'YYYY-MM-DD'
export const deliveryText = (d: string | null | undefined) => (d ? `${d.slice(0, 4)}年${Number(d.slice(5, 7))}月` : '')
export const monthsUntil = (d: string, now: Date = new Date()) => (Number(d.slice(0, 4)) - now.getFullYear()) * 12 + Number(d.slice(5, 7)) - 1 - now.getMonth()
export const monthsLabel = (n: number) => (n === 0 ? '今月' : n > 0 ? `あと${n}か月` : `${-n}か月経過`)

export const BIZ_COLOR: Record<string, string> = { 'illi Stays & Hotels': '#008CE3', 'Kyo Residence': '#796EFF', 'Setup Office': '#059669' }
export const nameOf = (p: Project) => `${displayNameOf(p)}${periodLabelOf(p) ? ` ${periodLabelOf(p)}` : ''}`
export const md = (iso: string) => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()}` }
export const todayYmd = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
export const daysSince = (iso: string | null | undefined, now: Date = new Date()) => {
  if (!iso) return null
  const d = new Date(iso)
  return Math.floor((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000)
}

// 色は「状態の識別」だけに使う。重要度：S＝赤の塗り／A＝赤／B＝橙／C＝灰／未評価＝点線
export const SEV_CLS: Record<string, string> = {
  S: 'bg-rose-600 text-white border-rose-600',
  A: 'bg-rose-50 text-rose-700 border-rose-300',
  B: 'bg-amber-50 text-amber-800 border-amber-300',
  C: 'bg-slate-50 text-slate-600 border-slate-300',
  '': 'bg-white text-slate-400 border-dashed border-slate-300',
}
export const kindCls = (k: string) => isPendingKind(k)
  ? 'bg-violet-50 text-violet-700 border-violet-200'
  : k === '発生済み' ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-orange-50 text-orange-800 border-orange-200'
