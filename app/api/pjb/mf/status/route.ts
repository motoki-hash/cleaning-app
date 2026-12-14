import { NextResponse } from 'next/server'
import { adminClient, missingEnv, requireUser } from '@/lib/pjb/mfServer'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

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
  const diag = { rowFound: !!data, dbError: error ? error.message : null, supabaseHost: host }
  if (error) return NextResponse.json({ missing, tableReady: false, connected: false, diag })
  return NextResponse.json({ missing, tableReady: true, connected: !!data, info: data ?? null, diag }, { headers: { 'Cache-Control': 'no-store' } })
}
