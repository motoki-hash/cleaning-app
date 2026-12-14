import { NextResponse } from 'next/server'
import { MF_API_BASE, adminClient, getAccessToken, requireUser } from '@/lib/pjb/mfServer'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

// 取り込んだ請求書のPDFを、マネーフォワードから取って見せる（アプリには保存しない）。body: { mf_id }
export async function POST(req: Request) {
  if (!(await requireUser(req))) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 })
  const admin = adminClient()
  if (!admin) return NextResponse.json({ error: 'サーバーの設定が足りません' }, { status: 500 })
  const b = await req.json().catch(() => null) as { mf_id?: string } | null
  if (!b?.mf_id || !/^[A-Za-z0-9_-]+$/.test(b.mf_id)) return NextResponse.json({ error: '請求書が指定されていません' }, { status: 400 })
  // アプリに取り込んでいる請求書だけ
  const { data: row } = await admin.from('pjb_mf_billings').select('mf_id').eq('mf_id', b.mf_id).maybeSingle()
  if (!row) return NextResponse.json({ error: 'この請求書は取り込まれていません' }, { status: 404 })

  const tk = await getAccessToken(admin)
  if (!tk.ok) return NextResponse.json({ error: '接続の鍵を使えませんでした' }, { status: 400 })
  const auth = { Authorization: `Bearer ${tk.token}` }
  const one = await fetch(`${MF_API_BASE}/billings/${encodeURIComponent(b.mf_id)}`, { headers: { ...auth, Accept: 'application/json' }, cache: 'no-store' })
  if (!one.ok) return NextResponse.json({ error: `請求書を取得できませんでした（応答 ${one.status}）` }, { status: 502 })
  const url = String((await one.json() as { pdf_url?: string }).pdf_url || '')
  // マネーフォワードのPDFだけを取りに行く
  if (!/^https:\/\/invoice\.moneyforward\.com\//.test(url)) return NextResponse.json({ error: 'PDFの場所を確認できませんでした' }, { status: 502 })
  const pdf = await fetch(url, { headers: auth, cache: 'no-store' })
  if (!pdf.ok) return NextResponse.json({ error: `PDFを取得できませんでした（応答 ${pdf.status}）` }, { status: 502 })
  return new Response(pdf.body, { headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store', 'Content-Disposition': 'inline; filename="invoice.pdf"' } })
}
