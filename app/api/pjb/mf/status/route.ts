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
  if (error) return NextResponse.json({ missing, tableReady: false, connected: false })
  return NextResponse.json({ missing, tableReady: true, connected: !!data, info: data ?? null }, { headers: { 'Cache-Control': 'no-store' } })
}
