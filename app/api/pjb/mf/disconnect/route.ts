import { NextResponse } from 'next/server'
import { adminClient, requireUser } from '@/lib/pjb/mfServer'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

// アプリ側に保存している接続情報（トークン）を削除する。マネーフォワード側の連携解除は、アプリポータルの「連携中アプリ」で行う
export async function POST(req: Request) {
  const user = await requireUser(req)
  if (!user) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 })
  const admin = adminClient()
  if (!admin) return NextResponse.json({ error: 'サーバーの設定が未完了です' }, { status: 500 })
  const { error } = await admin.from('pjb_mf_connection').delete().eq('id', 1)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
