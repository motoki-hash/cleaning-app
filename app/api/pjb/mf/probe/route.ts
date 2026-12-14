import { NextResponse } from 'next/server'
import { MF_API_BASE, adminClient, getAccessToken, requireUser } from '@/lib/pjb/mfServer'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

// 接続のテスト：請求書の一覧を1回だけ読んで、「どんな項目があるか」だけを返す。
// 請求書の中身（取引先名・金額・番号など）は、返さない・保存しない。返すのは、項目の名前と型、件数、状態の種類（支払状況など）だけ。
// ログインしている人だけが使える。

// 値を出さずに、形（項目名と型）だけにする
function shape(v: unknown, depth = 0): unknown {
  if (v === null) return 'null'
  if (Array.isArray(v)) return v.length === 0 ? 'array(0)' : { [`array(${v.length})`]: depth >= 3 ? '…' : shape(v[0], depth + 1) }
  if (typeof v === 'object') {
    if (depth >= 3) return 'object'
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, shape(x, depth + 1)]))
  }
  if (typeof v === 'string') return /^\d{4}-\d{2}-\d{2}/.test(v) ? 'string(date)' : /^https?:\/\//.test(v) ? 'string(url)' : 'string'
  return typeof v
}

// 種類が少ない項目（状態など）は、種類と件数を出す。名前・金額・番号などは出さない
const ENUM_KEYS = ['payment_status', 'posting_status', 'email_status', 'download_status', 'transfer_status', 'is_downloaded', 'is_locked', 'use_invoice_template', 'document_name']

export async function POST(req: Request) {
  if (!(await requireUser(req))) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 })
  const admin = adminClient()
  if (!admin) return NextResponse.json({ error: 'サーバーの設定が足りません' }, { status: 500 })

  const tk = await getAccessToken(admin)
  if (!tk.ok) return NextResponse.json({ error: '接続の鍵を使えませんでした', reason: tk.reason, status: tk.status ?? null }, { status: 400 })
  const auth = { Authorization: `Bearer ${tk.token}`, Accept: 'application/json' }
  const out: Record<string, unknown> = { token_refreshed: tk.refreshed }

  // 1) 一覧
  const lr = await fetch(`${MF_API_BASE}/billings?per_page=100&page=1`, { headers: auth, cache: 'no-store' })
  out.list_status = lr.status
  out.list_headers = Object.fromEntries(['retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'ratelimit-limit', 'ratelimit-remaining'].map(h => [h, lr.headers.get(h)]).filter(([, v]) => v))
  const lraw = await lr.text()
  let lj: unknown = null
  try { lj = JSON.parse(lraw) } catch { /* JSONでない */ }
  if (!lr.ok || lj === null) {
    out.list_error_head = lraw.slice(0, 300)   // エラーの文面の先頭だけ（請求書の中身は入らない）
    return NextResponse.json(out)
  }

  // 一覧の本体（配列）を探す
  const top = lj as Record<string, unknown>
  const arrKey = Array.isArray(lj) ? '(top)' : Object.keys(top).find(k => Array.isArray(top[k]))
  const rows = (Array.isArray(lj) ? lj : arrKey ? top[arrKey] : []) as Array<Record<string, unknown>>
  out.list_top_level = Array.isArray(lj) ? 'array' : Object.fromEntries(Object.entries(top).map(([k, v]) => [k, Array.isArray(v) ? `array(${v.length})` : shape(v)]))
  if (!Array.isArray(lj)) for (const [k, v] of Object.entries(top)) if (!Array.isArray(v) && v && typeof v === 'object') out[`pagination_values:${k}`] = Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => typeof x === 'number' || x === null || typeof x === 'boolean'))
  out.list_count = rows.length
  out.billing_fields = rows[0] ? shape(rows[0]) : null
  const enums: Record<string, Record<string, number>> = {}
  for (const k of ENUM_KEYS) {
    const m: Record<string, number> = {}
    for (const r of rows) if (k in r) { const v = String(r[k]); m[v] = (m[v] || 0) + 1 }
    if (Object.keys(m).length) enums[k] = m
  }
  out.enums = enums
  const dates = (k: string) => rows.map(r => r[k]).filter((x): x is string => typeof x === 'string').sort()
  const bd = dates('billing_date'); out.billing_date_range = bd.length ? [bd[0], bd[bd.length - 1]] : null

  // 2) 1件だけ：品目が入っているか
  const first = rows[0]
  if (first?.id !== undefined) {
    const sr = await fetch(`${MF_API_BASE}/billings/${encodeURIComponent(String(first.id))}`, { headers: auth, cache: 'no-store' })
    out.single_status = sr.status
    if (sr.ok) { const sj = await sr.json().catch(() => null); out.single_fields = sj ? shape(sj) : null }
  }

  // 3) PDFの取得に、ログインの鍵が要るか（中身は読まない）
  const pdfUrl = typeof first?.pdf_url === 'string' ? first.pdf_url : null
  if (pdfUrl) {
    try {
      const host = new URL(pdfUrl).host
      out.pdf_host = host
      const a = await fetch(pdfUrl, { redirect: 'manual', cache: 'no-store' }); out.pdf_without_token = a.status; a.body?.cancel()
      const b = await fetch(pdfUrl, { headers: auth, redirect: 'manual', cache: 'no-store' }); out.pdf_with_token = b.status; out.pdf_content_type = b.headers.get('content-type'); b.body?.cancel()
    } catch { out.pdf_check = '失敗' }
  }
  return NextResponse.json(out)
}
