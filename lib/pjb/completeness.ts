import { phaseIndex, type Risk } from './meeting'
import type { Project } from './types'

// データの充足率。「管理に必要な情報が入っているか」を、案件のフェーズに応じて数える。
// 入っていない項目は「不足」であって「正常」ではない。判断する材料がないものは、数に入れず「判定不可」のままにする。
// 日付や担当者を、根拠なしに自動で入れることはしない（入力画面へ移動するだけ）。
export type CompletenessInput = {
  project: Project
  pmNames: string[]; qaNames: string[]; designNames: string[]
  totalBudget: number
  openKnown: boolean                          // OPEN見込み（OPEN日・または版のOPEN週から出せる）
  phase: string | null                        // 全体会議と同じ判定（確定版から自動／なければ最新の更新）
  roughCount: number; hasFinal: boolean
  openRisks: Risk[]
}

export type ItemKey = 'pm' | 'open' | 'budget' | 'rough' | 'final' | 'sales' | 'qa' | 'design' | 'severity'
export type Missing = { key: ItemKey; label: string; href: string; hint: string }

type Def = {
  key: ItemKey; label: string; hint: string
  minPhase: number                          // このフェーズ（0=企画・設計 … 4=OPEN済）から必要
  applies?: (i: CompletenessInput) => boolean
  ok: (i: CompletenessInput) => boolean
  href: (id: string) => string
}

const DEFS: Def[] = [
  { key: 'pm', label: '進行管理の担当', hint: '案件ページの担当者', minPhase: 0, ok: i => i.pmNames.length > 0, href: id => `/pjb/${id}` },
  { key: 'open', label: 'OPEN見込み', hint: 'スケジュールのOPEN週（またはOPEN日）', minPhase: 0, ok: i => i.openKnown, href: id => `/pjb/${id}/schedule` },
  { key: 'budget', label: 'PJ総予算', hint: '予実管理で入力', minPhase: 0, ok: i => i.totalBudget > 0, href: id => `/pjb/${id}/budget` },
  { key: 'rough', label: '概算スケジュール', hint: 'スケジュール（概算）を作る', minPhase: 1, ok: i => i.roughCount > 0, href: id => `/pjb/${id}/schedule` },
  { key: 'final', label: '確定版の印', hint: '版が複数あるので、使う版に確定の印を付ける', minPhase: 1, applies: i => i.roughCount > 1, ok: i => i.hasFinal, href: id => `/pjb/${id}/schedule` },
  { key: 'sales', label: '売上計上月', hint: '案件ページの基本情報', minPhase: 1, ok: i => !!i.project.sales_month, href: id => `/pjb/${id}` },
  { key: 'qa', label: '品質管理の担当', hint: '案件ページの担当者', minPhase: 2, ok: i => i.qaNames.length > 0, href: id => `/pjb/${id}` },
  { key: 'design', label: 'デザインの担当', hint: '案件ページの担当者', minPhase: 2, ok: i => i.designNames.length > 0, href: id => `/pjb/${id}` },
  { key: 'severity', label: 'リスクの重要度', hint: '重要度が未評価のリスクがあります', minPhase: 0, applies: i => i.openRisks.length > 0, ok: i => i.openRisks.every(r => !!r.severity), href: id => `/pjb/${id}/risks` },
]
export const ITEM_LABEL: Record<ItemKey, string> = Object.fromEntries(DEFS.map(d => [d.key, d.label])) as Record<ItemKey, string>

export type Completeness = {
  phaseKnown: boolean
  applicable: number; ok: number; rate: number | null   // 必要な項目が無ければ rate は null（判定不可）
  missing: Missing[]
}

export function completenessOf(i: CompletenessInput): Completeness {
  const idx = phaseIndex(i.phase)
  const phaseKnown = idx >= 0
  // フェーズが分からない案件は、見積・契約の段階として扱う（スケジュールが無いこと自体が、不足の原因のことが多い）
  const at = phaseKnown ? idx : 1
  const missing: Missing[] = []
  let applicable = 0
  for (const d of DEFS) {
    if (at < d.minPhase) continue
    if (d.applies && !d.applies(i)) continue
    applicable++
    if (!d.ok(i)) missing.push({ key: d.key, label: d.label, href: d.href(i.project.id), hint: d.hint })
  }
  return { phaseKnown, applicable, ok: applicable - missing.length, rate: applicable > 0 ? (applicable - missing.length) / applicable : null, missing }
}
