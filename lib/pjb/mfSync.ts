import type { SupabaseClient } from '@supabase/supabase-js'
import { MF_API_BASE, getAccessToken } from '@/lib/pjb/mfServer'
import { findInvoiceCodes, invoiceCodeOf } from '@/lib/pjb/mfCode'

// マネーフォワード クラウド請求書 → アプリへの取り込み（読み取り専用）。
//  1) 請求書の一覧を全部読んで、pjb_mf_billings（写し）に入れる（マネーフォワードで消えたものは、写しからも消す）
//  2) 請求書コードが合う請求書は、その案件の売上請求（pjb_sales_invoices）に入れる。合わないものは取り込み箱に残す
// マネーフォワード側の毎日 1:00〜6:00（日本時間）は、メンテナンスのため、取りに行かない。

type MfItem = Record<string, unknown>
type Billing = {
  mf_id: string; billing_number: string; title: string; memo: string; note: string; partner_name: string
  billing_date: string | null; due_date: string | null; sales_date: string | null
  amount_excl: number; amount_incl: number; payment_status: string; mf_updated_at: string | null
}
type MirrorRow = Billing & { project_id: string | null; assign_source: string; ignored: boolean }

export type SyncResult = { ok: boolean; note: string; fetched?: number; linked?: number; inbox?: number; removed?: number; sumMismatch?: number; skipped?: boolean }

const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v))
const num = (v: unknown) => { const n = Number(str(v).replace(/,/g, '')); return Number.isFinite(n) ? n : 0 }
const dt = (v: unknown) => { const m = str(v).match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/); return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null }

export const inMaintenance = (now = new Date()) => { const h = (now.getUTCHours() + 9) % 24; return h >= 1 && h < 6 }

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

async function fetchAllBillings(token: string): Promise<{ ok: true; items: MfItem[] } | { ok: false; note: string }> {
  const items: MfItem[] = []
  for (let page = 1; page <= 50; page++) {
    let res: Response | null = null
    for (let attempt = 0; attempt < 3; attempt++) {
      res = await fetch(`${MF_API_BASE}/billings?per_page=100&page=${page}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, cache: 'no-store' })
      if (res.status !== 429) break
      const wait = Math.min(Number(res.headers.get('retry-after')) || 5, 15)
      await sleep(wait * 1000)
    }
    if (!res || !res.ok) return { ok: false, note: `一覧の取得に失敗しました（ページ${page}・応答 ${res?.status ?? '—'}）` }
    const j = await res.json() as { data?: MfItem[]; pagination?: { total_pages?: number } }
    items.push(...(j.data ?? []))
    if (page >= (j.pagination?.total_pages ?? 1)) return { ok: true, items }
    await sleep(300)
  }
  return { ok: false, note: 'ページ数が多すぎるため、途中で止めました' }
}

function toBilling(x: MfItem): Billing {
  return {
    mf_id: str(x.id), billing_number: str(x.billing_number), title: str(x.title), memo: str(x.memo), note: str(x.note),
    partner_name: str(x.partner_name), billing_date: dt(x.billing_date), due_date: dt(x.due_date), sales_date: dt(x.sales_date),
    amount_excl: num(x.subtotal_price), amount_incl: num(x.total_price), payment_status: str(x.payment_status),
    mf_updated_at: str(x.updated_at) ? new Date(str(x.updated_at).replace(/\//g, '-')).toISOString() : null,
  }
}

async function fetchAllRows<T>(admin: SupabaseClient, table: string, cols: string): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from(table).select(cols).range(from, from + 999)
    if (error) throw new Error(`${table}: ${error.message}`)
    out.push(...((data || []) as unknown as T[]))
    if (!data || data.length < 1000) break
  }
  return out
}

// 写し → 売上請求への反映（割り当て済み＝案件あり・対象外でない、のものだけが売上請求になる）
export async function reconcileInvoices(admin: SupabaseClient, rows: MirrorRow[]): Promise<{ linked: number; inbox: number }> {
  const existing = await fetchAllRows<{ id: string; mf_billing_id: string; project_id: string }>(admin, 'pjb_sales_invoices', 'id, mf_billing_id, project_id')
  const byMf = new Map(existing.filter(e => e.mf_billing_id).map(e => [e.mf_billing_id, e]))
  let linked = 0, inbox = 0
  for (const b of rows) {
    const cur = byMf.get(b.mf_id)
    if (!b.project_id || b.ignored) {
      inbox += b.ignored ? 0 : 1
      if (cur) await admin.from('pjb_sales_invoices').delete().eq('id', cur.id)
      continue
    }
    linked++
    const paid = b.payment_status === '入金済み'
    const fields = {
      project_id: b.project_id, invoice_no: b.billing_number, invoice_date: b.billing_date,
      amount_excl: b.amount_excl, amount_incl: b.amount_incl, due_date: b.due_date,
      // マネーフォワードは入金日・入金額を返さない。「入金済み」は全額入金とみなし、入金日は空にする
      received_at: null as string | null, received_amount: paid ? b.amount_incl : null,
      updated_at: new Date().toISOString(),
    }
    if (cur) {
      const { error } = await admin.from('pjb_sales_invoices').update({ ...fields, ...(cur.project_id !== b.project_id ? { sales_item_id: null } : {}) }).eq('id', cur.id)
      if (error) throw new Error(`売上請求の更新: ${error.message}`)
    } else {
      const { error } = await admin.from('pjb_sales_invoices').insert({ ...fields, mf_billing_id: b.mf_id, notes: '' })
      if (error) throw new Error(`売上請求の追加: ${error.message}`)
    }
  }
  return { linked, inbox }
}

export async function runSync(admin: SupabaseClient): Promise<SyncResult> {
  const finish = async (r: SyncResult) => {
    await admin.from('pjb_mf_connection').update({ last_sync_at: new Date().toISOString(), last_sync_note: r.note }).eq('id', 1)
    return r
  }
  if (inMaintenance()) return { ok: true, skipped: true, note: 'マネーフォワードのメンテナンス時間（1:00〜6:00）のため、取り込みを見送りました' }
  const tk = await getAccessToken(admin)
  if (!tk.ok) return { ok: false, note: tk.reason === 'not_connected' ? '連携されていません' : tk.reason === 'config' ? 'サーバーの設定が足りません' : `接続の鍵を更新できませんでした${tk.status ? `（応答 ${tk.status}）` : ''}。連携をやり直してください` }

  const got = await fetchAllBillings(tk.token)
  if (!got.ok) return finish({ ok: false, note: got.note })
  // 請求書以外（IDがないもの）は読み飛ばす
  const billings = got.items.map(toBilling).filter(b => b.mf_id)
  const sumMismatch = got.items.filter(x => Math.abs(num(x.subtotal_price) + num(x.excise_price) - num(x.total_price)) > 1).length

  try {
    const [mirror, projects] = await Promise.all([
      fetchAllRows<MirrorRow>(admin, 'pjb_mf_billings', '*'),
      fetchAllRows<{ id: string }>(admin, 'pjb_projects', 'id'),
    ])
    const byCode = new Map<string, string[]>()
    for (const p of projects) { const c = invoiceCodeOf(p.id); byCode.set(c, [...(byCode.get(c) ?? []), p.id]) }
    const prev = new Map(mirror.map(m => [m.mf_id, m]))

    const next: MirrorRow[] = billings.map(b => {
      const old = prev.get(b.mf_id)
      // 人が割り当てたものは、そのまま。それ以外は、請求書コード（メモ・件名・備考）で決める。コードが1つの案件に決まらなければ、取り込み箱に残す
      let project_id: string | null = null, assign_source = ''
      if (old?.assign_source === 'manual') { project_id = old.project_id; assign_source = 'manual' }
      else {
        const ids = Array.from(new Set(findInvoiceCodes(b.memo, b.title, b.note).flatMap(c => byCode.get(c) ?? [])))
        if (ids.length === 1) { project_id = ids[0]; assign_source = 'code' }
      }
      return { ...b, project_id, assign_source, ignored: old?.ignored ?? false }
    })

    for (let i = 0; i < next.length; i += 200) {
      const { error } = await admin.from('pjb_mf_billings').upsert(next.slice(i, i + 200).map(r => ({ ...r, synced_at: new Date().toISOString() })), { onConflict: 'mf_id' })
      if (error) throw new Error(`写しの保存: ${error.message}`)
    }
    // マネーフォワードで消えた請求書：写しと、そこから作った売上請求を消す（一覧を最後まで読めたときだけ）
    const alive = new Set(next.map(n => n.mf_id))
    const gone = mirror.filter(m => !alive.has(m.mf_id)).map(m => m.mf_id)
    for (let i = 0; i < gone.length; i += 100) {
      const ids = gone.slice(i, i + 100)
      await admin.from('pjb_sales_invoices').delete().in('mf_billing_id', ids)
      await admin.from('pjb_mf_billings').delete().in('mf_id', ids)
    }
    const { linked, inbox } = await reconcileInvoices(admin, next)
    return finish({ ok: true, fetched: next.length, linked, inbox, removed: gone.length, sumMismatch, note: `${next.length}件を確認（案件に入った ${linked}件／取り込み箱 ${inbox}件／マネーフォワードで消えたため削除 ${gone.length}件）` })
  } catch (e) {
    return finish({ ok: false, note: `取り込みに失敗しました：${e instanceof Error ? e.message : String(e)}` })
  }
}
