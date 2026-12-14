import { NextResponse } from 'next/server'
import { adminClient, missingEnv, requireUser } from '@/lib/pjb/mfServer'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

// 連携の状況（トークンそのものは返さない）
export async function GET(req: Request) {
  const user = await requireUser(req)
  if (!user) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 })
  const missing = missingEnv()
  const admin = adminClient()
  if (!admin) return NextResponse.json({ missing, tableReady: false, connected: false })
  const { data, error } = await admin.from('pjb_mf_connection').select('scope, connected_by, connected_at, expires_at, last_sync_at, last_sync_note').eq('id', 1).maybeSingle()
  // 診断用（鍵や値は含めない）：読めた行の有無と、エラーの文面、つないでいるSupabaseの名前（ブラウザにも公開されている値）
  let host = ''
  try { host = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || '').host } catch { /* なし */ }
  // 鍵の種類だけ（鍵そのものは出さない）：JWTの「role」「ref」、または新しい形式の接頭辞
  const keyKind = (() => {
    const k = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
    if (!k) return 'なし'
    if (k.startsWith('sb_secret_')) return 'sb_secret'
    if (k.startsWith('sb_publishable_')) return 'sb_publishable'
    try { const p = JSON.parse(Buffer.from(k.split('.')[1] || '', 'base64url').toString('utf8')); return `role=${p.role ?? '?'} ref=${p.ref ?? '?'}` } catch { return '形式が読めない' }
  })()
  // 他の表が読めるか（制限つきの鍵だと、0件になる）
  const { count: projectCount } = await admin.from('pjb_projects').select('id', { count: 'exact', head: true })
  const { count: connCount } = await admin.from('pjb_mf_connection').select('id', { count: 'exact', head: true })
  const diag = { rowFound: !!data, dbError: error ? error.message : null, supabaseHost: host, keyKind, projectCount: projectCount ?? null, connCount: connCount ?? null }
  if (error) return NextResponse.json({ missing, tableReady: false, connected: false, diag })
  return NextResponse.json({ missing, tableReady: true, connected: !!data, info: data ?? null, diag }, { headers: { 'Cache-Control': 'no-store' } })
}
