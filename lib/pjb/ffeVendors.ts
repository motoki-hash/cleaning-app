import { counted, exclOf, lineIncl, type FfeItem, type Money } from './ffe'

// FFEの購入先別の集計と、請求書との突合。
// ・購入先が空の品目は「購入先未定」にまとめる（キャンセルした品目は、合計にも件数にも入れない）
// ・購入先の表記ゆれ（全角・半角、大文字・小文字、前後の空白）は、同じ購入先として集計する
// ・請求書の金額は税込。差額＝請求書の合計 − FFEの合計（税込）。プラスは「請求のほうが多い」

export type FfeInvoice = {
  id: string
  project_id: string
  vendor: string
  invoice_no: string
  invoice_date: string | null
  amount_incl: number
  note: string
  file_path?: string | null     // 保存したPDFの場所（SQLパッチ047）
  file_name?: string | null
  created_at: string
}

export const UNDECIDED_KEY = '__undecided'
export const UNDECIDED_LABEL = '購入先未定'

export const vendorKey = (v: string | null | undefined): string => (v ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()

export type VendorState = 'undecided' | 'noInvoice' | 'match' | 'over' | 'under' | 'invoiceOnly'
export const STATE_LABEL: Record<VendorState, string> = {
  undecided: '購入先未定', noInvoice: '請求書なし', match: '一致', over: '請求が多い', under: '請求が少ない', invoiceOnly: '品目なし（請求書のみ）',
}

export type VendorRow = {
  key: string
  name: string                 // 表示名（いちばん多く使われている表記）
  spellings: string[]          // 表記ゆれ（2つ以上あるときだけ意味がある）
  items: FfeItem[]             // キャンセルを除く
  count: number
  noPriceCount: number         // 単価が未入力（0円）の品目
  unselectedCount: number      // ステータスが「未選定」の品目
  total: Money
  invoices: FfeInvoice[]
  invoiceTotal: number
  diff: number | null          // 請求書の合計 − FFEの合計（税込）。請求書がなければ null
  state: VendorState
}

export function groupByVendor(allItems: FfeItem[], invoices: FfeInvoice[]): VendorRow[] {
  const items = allItems.filter(counted)
  const map = new Map<string, { raws: string[]; items: FfeItem[] }>()
  for (const it of items) {
    const k = vendorKey(it.vendor) || UNDECIDED_KEY
    const g = map.get(k) ?? { raws: [], items: [] }
    g.items.push(it)
    if (k !== UNDECIDED_KEY) g.raws.push(it.vendor.trim())
    map.set(k, g)
  }
  const invBy = new Map<string, FfeInvoice[]>()
  for (const inv of invoices) {
    const k = vendorKey(inv.vendor)
    if (!k) continue
    invBy.set(k, [...(invBy.get(k) ?? []), inv])
  }
  for (const [k, list] of Array.from(invBy.entries())) if (!map.has(k)) map.set(k, { raws: list.map(i => i.vendor.trim()), items: [] })

  const rows: VendorRow[] = []
  for (const [key, g] of Array.from(map.entries())) {
    const counts = new Map<string, number>()
    for (const r of g.raws) counts.set(r, (counts.get(r) ?? 0) + 1)
    const spellings = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).map(x => x[0])
    const invs = (invBy.get(key) ?? []).slice().sort((a, b) => (a.invoice_date ?? '').localeCompare(b.invoice_date ?? '') || a.created_at.localeCompare(b.created_at))
    let incl = 0, excl = 0
    for (const it of g.items) { const l = lineIncl(it); incl += l; excl += exclOf(l) }
    const invoiceTotal = invs.reduce((s, i) => s + (Number(i.amount_incl) || 0), 0)
    const undecided = key === UNDECIDED_KEY
    const diff = !undecided && invs.length > 0 ? invoiceTotal - incl : null
    const state: VendorState = undecided ? 'undecided'
      : g.items.length === 0 ? 'invoiceOnly'
      : invs.length === 0 ? 'noInvoice'
      : diff === 0 ? 'match' : (diff as number) > 0 ? 'over' : 'under'
    rows.push({
      key, name: undecided ? UNDECIDED_LABEL : (spellings[0] ?? key), spellings, items: g.items, count: g.items.length,
      noPriceCount: g.items.filter(i => !(Number(i.unit_price) > 0)).length,
      unselectedCount: g.items.filter(i => i.status === '未選定').length,
      total: { incl, excl }, invoices: invs, invoiceTotal, diff, state,
    })
  }
  // 購入先未定を先頭、あとは合計が大きい順
  return rows.sort((a, b) => (a.key === UNDECIDED_KEY ? -1 : b.key === UNDECIDED_KEY ? 1 : b.total.incl - a.total.incl || a.name.localeCompare(b.name, 'ja')))
}
