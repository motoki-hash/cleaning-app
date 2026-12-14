import { NextResponse } from 'next/server'
import { adminClient, requireUser } from '@/lib/pjb/mfServer'
import { reconcileInvoices } from '@/lib/pjb/mfSync'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

// 取り込み箱の請求書を、案件に割り当てる／割り当てを外す／対象外にする。
// body: { mf_id, project_id?: string | null, ignored?: boolean }
export async function POST(req: Request) {
  if (!(await requireUser(req))) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 })
  const admin = adminClient()
  if (!admin) return NextResponse.json({ error: 'サーバーの設定が足りません' }, { status: 500 })
  const b = await req.json().catch(() => null) as { mf_id?: string; project_id?: string | null; ignored?: boolean } | null
  if (!b?.mf_id) return NextResponse.json({ error: '請求書が指定されていません' }, { status: 400 })

  const patch: Record<string, unknown> = {}
  if (b.project_id !== undefined) {
    if (b.project_id) {
      const { data: p } = await admin.from('pjb_projects').select('id').eq('id', b.project_id).maybeSingle()
      if (!p) return NextResponse.json({ error: '案件が見つかりません' }, { status: 400 })
      Object.assign(patch, { project_id: b.project_id, assign_source: 'manual', ignored: false })
    } else {
      Object.assign(patch, { project_id: null, assign_source: '' })   // 外すと、次の取り込みで、コードがあれば自動で入り直す
    }
  }
  if (b.ignored !== undefined) Object.assign(patch, { ignored: b.ignored, ...(b.ignored ? { project_id: null, assign_source: '' } : {}) })
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: '変更がありません' }, { status: 400 })

  const { data, error } = await admin.from('pjb_mf_billings').update(patch).eq('mf_id', b.mf_id).select('*').maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data) return NextResponse.json({ error: '請求書が見つかりません' }, { status: 404 })
  try { await reconcileInvoices(admin, [data]) } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 }) }
  return NextResponse.json({ ok: true })
}
