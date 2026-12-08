import { toYmd, parseYmd, diffDays } from '@/lib/pjb/schedule'
import { TARGET_MARGIN, isClosedStatus, riskNeedsDecision, severityRank, type Risk } from '@/lib/pjb/meeting'
import type { Row } from './shared'

// 会議を終えたときの、全案件・全リスクの状態（pjb_meetings.snapshot に保存する）。
// 次の会議で、これと「いま」を比べて、悪化した事項を出す。元のデータは書き換えない。
export type SnapProject = { n: string; st: string; lv: number; h: string; open: string | null; base: string | null; gr: number | null; mg: number | null }
export type SnapRisk = { p: string; t: string; sv: string; st: string; due: string | null; dec: boolean; ao: boolean }
export type Snapshot = { v: 1; taken_at: string; projects: Record<string, SnapProject>; risks: Record<string, SnapRisk> }

export function buildSnapshot(rows: Row[], risks: Risk[]): Snapshot {
  const projects: Record<string, SnapProject> = {}
  for (const r of rows) {
    projects[r.p.id] = {
      n: r.p.name, st: r.p.status, lv: r.level, h: r.last?.health ?? '',
      open: r.open ? toYmd(r.open.date) : null, base: r.baseline ? toYmd(r.baseline) : null,
      gr: r.budget.gapRate, mg: r.budget.margin,
    }
  }
  const rs: Record<string, SnapRisk> = {}
  for (const k of risks) {
    rs[k.id] = { p: k.project_id, t: k.title, sv: k.severity ?? '', st: k.status, due: k.due_date, dec: riskNeedsDecision(k), ao: !!k.affects_open }
  }
  return { v: 1, taken_at: new Date().toISOString(), projects, risks: rs }
}

const HEALTH_RANK: Record<string, number> = { 順調: 0, 注意: 1, 遅れ: 2 }
const md = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`

// 前回の会議から、悪化したこと。リスク単位と、案件単位に分けて返す（理由の文を付けて）
export function worsenedSince(snap: Snapshot, rows: Row[], risks: Risk[], today: string): { risk: Map<string, string[]>; project: Map<string, string[]> } {
  const byRisk = new Map<string, string[]>()
  const byProject = new Map<string, string[]>()
  const takenDay = toYmd(new Date(snap.taken_at))

  for (const r of risks) {
    if (isClosedStatus(r.status)) continue
    const prev = snap.risks[r.id]
    if (!prev) continue   // 前回なかったものは「新規」
    const why: string[] = []
    const cur = r.severity ?? ''
    if (prev.sv && cur && severityRank(cur) < severityRank(prev.sv)) why.push(`重要度 ${prev.sv}→${cur}`)
    const prevOver = !!prev.due && prev.due < takenDay
    if (r.due_date && r.due_date < today && !prevOver) why.push('期限を過ぎた')
    if (prev.due && r.due_date && r.due_date > prev.due) why.push(`期限を後ろへ（${md(prev.due)}→${md(r.due_date)}）`)
    if (r.affects_open && !prev.ao) why.push('開業への影響が付いた')
    if (why.length > 0) byRisk.set(r.id, why)
  }

  for (const row of rows) {
    const prev = snap.projects[row.p.id]
    if (!prev) continue
    const why: string[] = []
    const h = row.last?.health ?? ''
    if (prev.h && h && (HEALTH_RANK[h] ?? 0) > (HEALTH_RANK[prev.h] ?? 0)) why.push(`状態 ${prev.h}→${h}`)
    if (prev.open && row.open) {
      const d = diffDays(parseYmd(prev.open), row.open.date)
      if (d > 0) why.push(`OPEN見込みが${d}日遅れた`)
    }
    if ((row.budget.gapRate ?? 0) > 0.01 && (prev.gr ?? 0) <= 0.01) why.push('総予算を1%超えて上振れ')
    if (row.budget.margin !== null && row.budget.margin < TARGET_MARGIN && (prev.mg === null || prev.mg >= TARGET_MARGIN)) why.push(`利益率が${TARGET_MARGIN * 100}%未満に`)
    if (why.length > 0) byProject.set(row.p.id, why)
  }
  return { risk: byRisk, project: byProject }
}
