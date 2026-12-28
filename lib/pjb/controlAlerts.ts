import { alertsOf, type AlertResult } from './alerts'
import { ganttRowOf } from './ganttSummary'
import { openDateOf, phaseIndex, isClosedStatus, type AutoPhase, type Decision, type Risk, type StatusUpdate } from './meeting'
import { hasBudgetKpi } from './calc'
import { usesDeliveryMonth } from './constants'
import { parseYmd } from './schedule'
import type { ProjectCardData } from './useProjectCards'
import type { ScheduleOverview } from './useScheduleOverview'
import type { Order, Project } from './types'

// 全案件ぶんの自動検知を、全体会議・ホームで同じ入力から計算する（画面ごとに判定がずれないように、ここに1つだけ置く）
export type ControlInput = {
  projects: Project[]; updates: StatusUpdate[]; risks: Risk[]; decisions: Decision[]
  autoBy: Map<string, AutoPhase>; cards: ProjectCardData[]; ov: ScheduleOverview; ordersBy: Map<string, Order[]>
}

export function alertsForAll(i: ControlInput, now: Date = new Date()): Map<string, AlertResult[]> {
  const out = new Map<string, AlertResult[]>()
  if (i.ov.loading) return out
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const cardBy = new Map(i.cards.map(c => [c.project.id, c]))
  const lastBy = new Map<string, StatusUpdate>()
  for (const u of i.updates) if (!lastBy.has(u.project_id)) lastBy.set(u.project_id, u)   // updatesは新しい順
  const openRisksBy = new Map<string, Risk[]>()
  for (const r of i.risks) if (!isClosedStatus(r.status)) openRisksBy.set(r.project_id, [...(openRisksBy.get(r.project_id) ?? []), r])
  const decBy = new Map<string, Decision[]>()
  for (const d of i.decisions) if (d.project_id) decBy.set(d.project_id, [...(decBy.get(d.project_id) ?? []), d])

  for (const p of i.projects) {
    if (p.status !== '進行中') continue
    const scheds = i.ov.scheds.get(p.id) ?? []
    const gantt = ganttRowOf(p, scheds, i.ov.tasks.get(p.id) ?? [], i.ov.bars.get(p.id) ?? [], i.ov.baselines.get(p.id) ?? null, i.ov.actuals, i.ov.milestones.get(p.id) ?? [], now)
    const auto = i.autoBy.get(p.id)
    const open = openDateOf(p, auto?.openWeek)
    const card = cardBy.get(p.id)
    const last = lastBy.get(p.id) ?? null
    const myRisks = openRisksBy.get(p.id) ?? []
    const myDec = decBy.get(p.id) ?? []
    const lastAt = [last?.created_at, ...myRisks.map(x => x.last_progress_at ?? x.created_at), ...myDec.map(d => d.created_at)].filter((x): x is string => !!x).sort().slice(-1)[0] ?? null
    const gap = card && hasBudgetKpi(p.business) && card.totalBudget > 0 ? (card.executionBudget - card.totalBudget) / card.totalBudget : null
    out.set(p.id, alertsOf({
      today, status: p.status, phaseIdx: phaseIndex(auto?.phase ?? last?.phase),
      openDate: open?.date ?? null, baselineOpen: p.baseline_open_date ? parseYmd(p.baseline_open_date) : null, actualOpen: p.actual_open_date ? parseYmd(p.actual_open_date) : null,
      delivery: usesDeliveryMonth(p.business) ? { month: p.sales_month ?? null } : null,
      schedCount: scheds.length, hasFinal: scheds.some(x => x.is_final), gantt,
      budgetGapRate: gap, margin: card && card.bnsSell > 0 && card.costBasis !== 'none' ? card.grossMargin : null,
      orders: i.ordersBy.get(p.id) ?? [], openRisks: myRisks, decisions: myDec,
      lastActivityAt: lastAt, pmNames: card?.pmNames ?? (p.pm_name ? [p.pm_name] : []), pmNameField: p.pm_name ?? null,
    }))
  }
  return out
}
