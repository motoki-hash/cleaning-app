import type { BudgetCategory, Order, Project, SalesItem } from './types'
import { ORDERED_STATUSES, categorySales } from './calc'

// 売上の計上（引渡月に、その案件のBNS売上全額を計上する）と、売上請求（分割請求・入金）の集計。
// ・対象は「BNS予算」の項目だけ。「BNS外予算」は、BNSに入出金がないので、売上にも原価にも入れない
// ・BNS売上 ＝ 売上の内訳（pjb_sales_items）の合計（既存の計算と同じ）
// ・BNS原価予定 ＝ BNS予算で「原価に含める」項目の最新予算の合計
// ・BNS原価実績 ＝ BNS予算で「原価に含める」項目の、発注済み以降の発注の金額の合計

export type SalesInvoice = {
  id: string
  project_id: string
  sales_item_id: string | null
  invoice_no: string
  invoice_date: string | null
  amount_excl: number
  amount_incl: number
  due_date: string | null
  received_at: string | null
  received_amount: number | null
  file_path: string | null
  file_name: string | null
  notes: string
  created_at: string
  mf_billing_id?: string | null   // マネーフォワードから取り込んだ請求（SQLパッチ050）。空なら手入力
}

export const TAX_RATE = 1.1

// 請求1件の入金の状況。入金日か入金額があれば入金されたとみなす。請求の税込額に満たなければ「一部入金」
export type PayState = 'paid' | 'partial' | 'overdue' | 'unpaid'
export const PAY_LABEL: Record<PayState, string> = { paid: '入金済', partial: '一部入金', overdue: '期日超過', unpaid: '未入金' }
export function payState(inv: Pick<SalesInvoice, 'amount_incl' | 'received_at' | 'received_amount' | 'due_date'>, today = new Date().toISOString().slice(0, 10)): PayState {
  const got = Number(inv.received_amount) || 0
  const total = Number(inv.amount_incl) || 0
  if (inv.received_at || got > 0) return got > 0 && got < total ? 'partial' : 'paid'
  return inv.due_date && inv.due_date < today ? 'overdue' : 'unpaid'
}
// 入金の集計（税込）。入金額が空で入金日だけあるときは、請求額が入金されたとみなす
export function paySummary(invoices: SalesInvoice[], today?: string) {
  let invoiced = 0, received = 0, overdueCount = 0, overdueAmount = 0
  for (const i of invoices) {
    const total = Number(i.amount_incl) || 0
    const st = payState(i, today)
    const got = Number(i.received_amount) || (i.received_at ? total : 0)
    invoiced += total; received += got
    if (st === 'overdue') { overdueCount += 1; overdueAmount += total }
    if (st === 'partial') { /* 残りは未入金に入る */ }
  }
  return { invoiced, received, unpaid: Math.max(invoiced - received, 0), overdueCount, overdueAmount }
}
export const inclOf = (excl: number) => Math.round(excl * TAX_RATE)

export type RecognitionCheck = { key: string; ok: boolean; label: string; detail: string }

export type RecognitionSummary = {
  sales: number
  costPlanned: number
  costActual: number
  profitPlanned: number
  profitActual: number
  invoicedExcl: number
  invoicedIncl: number
  receivedTotal: number
  advanceBalance: number | null       // 前受金残高（計上前＝予定のとき。確定後は null）
  checks: RecognitionCheck[]
  salesDrift: number | null           // 確定後の変更（確定時との差）。確定前は null
  costDrift: number | null
  costOrders: Order[]                 // 原価実績の対象になった発注
}

const isBns = (c: BudgetCategory) => c.group_name === 'BNS予算'

export function recognitionSummary(
  project: Project, categories: BudgetCategory[], orders: Order[], salesItems: SalesItem[] | null, invoices: SalesInvoice[],
): RecognitionSummary {
  const bns = categories.filter(isBns)
  const bnsCost = bns.filter(c => c.counts_as_cost)
  const costIds = new Set(bnsCost.map(c => c.id))
  const sales = bns.reduce((s, c) => s + categorySales(c, salesItems), 0)
  const costPlanned = bnsCost.reduce((s, c) => s + (c.latest_budget || 0), 0)
  const costOrders = orders.filter(o => costIds.has(o.category_id) && ORDERED_STATUSES.has(o.status))
  const costActual = costOrders.reduce((s, o) => s + (o.order_amount || 0), 0)

  const invoicedExcl = invoices.reduce((s, i) => s + (Number(i.amount_excl) || 0), 0)
  const invoicedIncl = invoices.reduce((s, i) => s + (Number(i.amount_incl) || 0), 0)
  const receivedTotal = invoices.reduce((s, i) => s + (Number(i.received_amount) || 0), 0)
  const confirmed = project.recognition_status === '確定'

  const noInvoice = costOrders.filter(o => !o.invoice_received)
  const checks: RecognitionCheck[] = [
    {
      key: 'month', ok: !!project.sales_month,
      label: '計上月が入っている',
      detail: project.sales_month ? `${project.sales_month.slice(0, 7).replace('-', '年')}月` : '売上計上月が未設定です',
    },
    {
      key: 'handover', ok: !!project.handover_date,
      label: '引渡日が入っている',
      detail: project.handover_date ? project.handover_date : '引渡日が未入力です',
    },
    {
      key: 'invoice', ok: invoices.length > 0 && Math.round(invoicedExcl) === Math.round(sales),
      label: '売上の合計と、請求書の合計（税抜）が一致している',
      detail: invoices.length === 0 ? '売上請求が1件も登録されていません' : `売上 ${sales.toLocaleString('ja-JP')}円 − 請求 ${Math.round(invoicedExcl).toLocaleString('ja-JP')}円 ＝ ${Math.round(sales - invoicedExcl).toLocaleString('ja-JP')}円`,
    },
    {
      key: 'vendorInvoice', ok: noInvoice.length === 0,
      label: '原価の発注に、請求書を受け取っていないものがない',
      detail: noInvoice.length === 0 ? '（発注済み以降の発注は、すべて請求書を受領済み）' : `未受領 ${noInvoice.length}件：${noInvoice.slice(0, 3).map(o => o.title).join('、')}${noInvoice.length > 3 ? ' ほか' : ''}`,
    },
  ]

  return {
    sales, costPlanned, costActual,
    profitPlanned: sales - costPlanned, profitActual: sales - costActual,
    invoicedExcl, invoicedIncl, receivedTotal,
    advanceBalance: confirmed ? null : receivedTotal,
    checks,
    salesDrift: confirmed && project.recognized_sales != null ? Math.round(sales - project.recognized_sales) : null,
    costDrift: confirmed && project.recognized_cost != null ? Math.round(costPlanned - project.recognized_cost) : null,
    costOrders,
  }
}

// 引渡日から、計上月（その月の1日）を出す
export const monthOfDate = (d: string | null | undefined): string | null => (d && /^\d{4}-\d{2}/.test(d) ? `${d.slice(0, 7)}-01` : null)
