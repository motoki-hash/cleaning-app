import { diffDays } from './schedule'
import { STALE_DAYS, TARGET_MARGIN, isClosedStatus, riskIsOverdue, type Decision, type Risk } from './meeting'
import type { GanttRow } from './ganttSummary'
import type { Order } from './types'

// 自動アラート（16種）。既存のデータから判定できる異常を、PMの報告を待たずに検知する。保存はしない（見るたびに計算）。
// ・判定に必要なデータがないときは「判定不可（unknown）」。正常（ok）とは決して扱わない。
// ・同じ原因（root）のアラートが重なるときは、優先の高い1件だけを主（primary）にして、あとは「関連」として畳む。
export type AlertKey =
  | 'openDelay' | 'taskOverdue' | 'orderDue' | 'deliveryLate' | 'budgetOver' | 'marginLow' | 'payOverdue' | 'billingMissed'
  | 'riskOverdue' | 'decisionOverdue' | 'stale' | 'noPm' | 'noSchedule' | 'noFinal' | 'openUnset' | 'inconsistency'
export type AlertState = 'alert' | 'ok' | 'unknown'
export type AlertLevel = 'high' | 'mid'
type Root = 'open' | 'budget' | 'order' | 'staff' | 'risk' | 'data'

export type AlertCtx = {
  today: Date
  status: string
  phaseIdx: number                         // -1＝判定不可
  openDate: Date | null; baselineOpen: Date | null; actualOpen: Date | null
  delivery?: { month: string | null } | null   // Setup Office：概算スケジュールを作らず、納品月（売上月）で見る
  schedCount: number; hasFinal: boolean
  gantt: GanttRow | null
  budgetGapRate: number | null             // (実行費用−総予算)/総予算。総予算なし・対象外の事業は null
  margin: number | null                    // BNS利益率。売上なしは null
  orders: Order[]
  openRisks: Risk[]                        // 未解決のリスク
  decisions: Decision[]
  lastActivityAt: string | null
  pmNames: string[]; pmNameField: string | null
}
export type AlertResult = { key: AlertKey; label: string; state: AlertState; level: AlertLevel; detail: string; root: Root; shadowedBy?: AlertKey }

const META: Record<AlertKey, { label: string; root: Root; rank: number }> = {
  openUnset: { label: 'OPEN日未設定', root: 'open', rank: 0 },
  noFinal: { label: '確定版未設定', root: 'open', rank: 1 },
  noSchedule: { label: 'スケジュール未登録', root: 'open', rank: 2 },
  openDelay: { label: 'OPEN日の遅延', root: 'open', rank: 3 },
  taskOverdue: { label: '工程の期限超過', root: 'open', rank: 4 },
  budgetOver: { label: '予算超過', root: 'budget', rank: 0 },
  marginLow: { label: 'BNS利益率5%未満', root: 'budget', rank: 1 },
  orderDue: { label: '発注期限超過', root: 'order', rank: 0 },
  deliveryLate: { label: '納品遅延', root: 'order', rank: 1 },
  billingMissed: { label: '請求漏れ', root: 'order', rank: 2 },
  payOverdue: { label: '支払期限超過', root: 'order', rank: 3 },
  noPm: { label: '担当者未設定', root: 'staff', rank: 0 },
  stale: { label: '長期間更新なし', root: 'staff', rank: 1 },
  riskOverdue: { label: 'リスク対応期限超過', root: 'risk', rank: 0 },
  decisionOverdue: { label: '決定事項の未対応', root: 'risk', rank: 1 },
  inconsistency: { label: 'データの不整合', root: 'data', rank: 0 },
}
export const ALERT_LABEL = (k: AlertKey) => META[k].label

const PRE_ORDER = new Set(['見積依頼中', '見積受領', '発注待ち'])

export function alertsOf(c: AlertCtx): AlertResult[] {
  if (c.status !== '進行中') return []   // 進行中の案件だけを見る
  const t = c.today
  const out: AlertResult[] = []
  const add = (key: AlertKey, state: AlertState, detail: string, level: AlertLevel = 'mid') => out.push({ key, label: META[key].label, state, level, detail, root: META[key].root })

  // OPEN（Setup Officeは、OPEN日・概算スケジュールを使わないので、納品月の入力だけを見る）
  if (c.delivery) {
    add('openUnset', c.delivery.month ? 'ok' : 'alert', c.delivery.month ? '' : '納品月（売上月）が未設定')
    if (!c.delivery.month) out[out.length - 1].label = '納品月未設定'
    add('noFinal', 'ok', '')
    add('noSchedule', 'ok', '')
    add('openDelay', 'ok', '')
  } else {
    if (c.actualOpen) add('openUnset', 'ok', '')
    else if (!c.openDate) add('openUnset', 'alert', c.schedCount === 0 ? '概算スケジュールがなく、OPEN日も未設定' : 'スケジュールのOPEN週（またはOPEN日）が未設定')
    else add('openUnset', 'ok', '')
    if (c.schedCount > 1 && !c.hasFinal) add('noFinal', 'alert', `版が${c.schedCount}つあり、確定の印がない`)
    else add('noFinal', 'ok', '')
    if (c.schedCount === 0) c.phaseIdx === 0 ? add('noSchedule', 'ok', '') : add('noSchedule', 'alert', '概算スケジュールがない')
    else add('noSchedule', 'ok', '')
    if (c.actualOpen) add('openDelay', 'ok', '')
    else if (!c.openDate || !c.baselineOpen) add('openDelay', 'unknown', !c.baselineOpen ? '当初OPEN日が未固定' : 'OPEN見込みがない')
    else { const d = diffDays(c.baselineOpen, c.openDate); d > 0 ? add('openDelay', 'alert', `当初より${d}日遅れ`, d >= 7 ? 'high' : 'mid') : add('openDelay', 'ok', '') }
  }
  {
    const g = c.gantt
    const msOver = (g?.milestones ?? []).filter(m => m.planned_date && !m.actual_date && new Date(m.planned_date) < t)
    const hasActual = !!g?.actual || (g?.milestones ?? []).some(m => m.actual_date)
    if (!g || !g.latest) c.delivery ? add('taskOverdue', 'ok', '') : add('taskOverdue', 'unknown', '確定版のスケジュールがない')
    else if (!hasActual) add('taskOverdue', 'unknown', '実績が未入力のため判定できない')
    else { const n = g.overdueNoActual + msOver.length; n > 0 ? add('taskOverdue', 'alert', `予定を過ぎて、完了の実績がない：${n}件`) : add('taskOverdue', 'ok', '') }
  }

  // 予算
  if (c.budgetGapRate === null) add('budgetOver', 'unknown', '総予算が未設定、または対象外の事業')
  else c.budgetGapRate > 0.01 ? add('budgetOver', 'alert', `総予算より${(c.budgetGapRate * 100).toFixed(1)}%上振れ`, 'high') : add('budgetOver', 'ok', '')
  if (c.margin === null) add('marginLow', 'unknown', 'BNS売上が未設定、または原価が未入力')
  else c.margin < TARGET_MARGIN ? add('marginLow', 'alert', `利益率${(c.margin * 100).toFixed(1)}%（目標${TARGET_MARGIN * 100}%）`, c.margin < 0 ? 'high' : 'mid') : add('marginLow', 'ok', '')

  // 発注・支払
  {
    const ymd = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`
    const hasCol = c.orders.some(o => 'need_by' in o)
    // 発注期限：まだ発注していない（見積依頼中・見積受領・発注待ち）のうち、必要日を過ぎたもの
    const pre = c.orders.filter(o => PRE_ORDER.has(o.status))
    if (c.orders.length === 0) add('orderDue', 'unknown', '発注の登録がない')
    else if (!hasCol) add('orderDue', 'unknown', '発注の必要日の項目が、まだ使えない（SQLパッチ043が未実行）')
    else if (pre.length === 0) add('orderDue', 'ok', '')
    else if (!pre.some(o => o.need_by)) add('orderDue', 'unknown', `未発注${pre.length}件に、必要日が未入力`)
    else { const n = pre.filter(o => o.need_by && o.need_by < ymd).length; n > 0 ? add('orderDue', 'alert', `発注の必要日を過ぎて、未発注：${n}件`, 'high') : add('orderDue', 'ok', '') }
    // 納品遅延：発注済みで納品日がないもののうち、納品予定日を過ぎたもの
    const wait = c.orders.filter(o => o.status === '発注済' && !o.delivered_at)
    if (c.orders.length === 0) add('deliveryLate', 'unknown', '発注の登録がない')
    else if (!hasCol) add('deliveryLate', 'unknown', '納品予定日の項目が、まだ使えない（SQLパッチ043が未実行）')
    else if (wait.length === 0) add('deliveryLate', 'ok', '')
    else if (!wait.some(o => o.delivery_due)) add('deliveryLate', 'unknown', `納品待ち${wait.length}件に、納品予定日が未入力`)
    else { const n = wait.filter(o => o.delivery_due && o.delivery_due < ymd).length; n > 0 ? add('deliveryLate', 'alert', `納品予定日を過ぎて、未納品：${n}件`, 'high') : add('deliveryLate', 'ok', '') }
  }
  {
    const delivered = c.orders.filter(o => o.delivered_at)
    if (delivered.length === 0) add('billingMissed', 'unknown', '納品日の入力がない')
    else { const n = delivered.filter(o => !o.invoice_received && diffDays(new Date(o.delivered_at as string), t) >= 14).length; n > 0 ? add('billingMissed', 'alert', `納品から14日以上、請求書が未受領：${n}件`) : add('billingMissed', 'ok', '') }
    const withDue = c.orders.filter(o => o.invoice_due_date && !o.paid)
    if (c.orders.length === 0) add('payOverdue', 'unknown', '発注の登録がない')
    else if (!c.orders.some(o => o.invoice_due_date)) add('payOverdue', 'unknown', '支払期限が未入力')
    else { const n = withDue.filter(o => new Date(o.invoice_due_date as string) < t).length; n > 0 ? add('payOverdue', 'alert', `支払期限を過ぎて未払い：${n}件`, 'high') : add('payOverdue', 'ok', '') }
  }

  // 担当・更新
  c.pmNames.length === 0 ? add('noPm', 'alert', '進行管理の担当が未設定') : add('noPm', 'ok', '')
  if (!c.lastActivityAt) add('stale', 'unknown', '更新の記録がない')
  else { const d = diffDays(new Date(c.lastActivityAt), t); d >= STALE_DAYS ? add('stale', 'alert', `最後の更新から${d}日`) : add('stale', 'ok', '') }

  // リスク・決定
  if (c.openRisks.length === 0) add('riskOverdue', 'ok', '')
  else if (!c.openRisks.some(r => r.due_date)) add('riskOverdue', 'unknown', '未解決のリスクに期限が未入力')
  else { const todayYmd = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; const n = c.openRisks.filter(r => !isClosedStatus(r.status) && riskIsOverdue(r, todayYmd)).length; n > 0 ? add('riskOverdue', 'alert', `期限を過ぎた未解決のリスク：${n}件`, 'high') : add('riskOverdue', 'ok', '') }
  {
    const open = c.decisions.filter(d => !d.done)
    if (open.length === 0) add('decisionOverdue', 'ok', '')
    else if (!open.some(d => d.due_date)) add('decisionOverdue', 'unknown', '未完了の決定事項に期限が未入力')
    else { const todayYmd = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; const n = open.filter(d => d.due_date && d.due_date < todayYmd).length; n > 0 ? add('decisionOverdue', 'alert', `期限を過ぎた決定事項：${n}件`) : add('decisionOverdue', 'ok', '') }
  }

  // 不整合
  {
    const found: string[] = []
    if (c.openDate && c.gantt?.latest && diffDays(c.openDate, c.gantt.latest.end) > 28) found.push('OPEN日より後ろに、工程が続いている')
    if (c.pmNameField && c.pmNames.length > 0 && !c.pmNames.includes(c.pmNameField)) found.push('担当者の登録が食い違っている')
    found.length > 0 ? add('inconsistency', 'alert', found.join('／')) : add('inconsistency', 'ok', '')
  }

  // 同じ原因は、優先の高い1件だけを主にする
  const byRoot = new Map<Root, AlertResult[]>()
  for (const a of out) if (a.state === 'alert') byRoot.set(a.root, [...(byRoot.get(a.root) ?? []), a])
  for (const list of Array.from(byRoot.values())) {
    list.sort((a, b) => META[a.key].rank - META[b.key].rank)
    for (const a of list.slice(1)) a.shadowedBy = list[0].key
  }
  return out
}

export const primaryAlerts = (r: AlertResult[]) => r.filter(a => a.state === 'alert' && !a.shadowedBy).sort((a, b) => (a.level === b.level ? 0 : a.level === 'high' ? -1 : 1))
export const unknownAlerts = (r: AlertResult[]) => r.filter(a => a.state === 'unknown')
