import crypto from 'crypto'
import { NextResponse } from 'next/server'
import { adminClient, requireUser } from '@/lib/pjb/mfServer'
import { runSync } from '@/lib/pjb/mfSync'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'
export const maxDuration = 60

// POST：画面の「今すぐ取り込む」（ログインしている人だけ）
export async function POST(req: Request) {
  if (!(await requireUser(req))) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 })
  const admin = adminClient()
  if (!admin) return NextResponse.json({ error: 'サーバーの設定が足りません' }, { status: 500 })
  return NextResponse.json(await runSync(admin))
}

// GET：定期実行（Vercel Cron）。環境変数 CRON_SECRET が設定されていて、Authorization が合うときだけ動く
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET
  const got = req.headers.get('authorization') || ''
  const want = `Bearer ${secret ?? ''}`
  const same = !!secret && got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want))
  if (!same) return NextResponse.json({ error: '認証できません' }, { status: 401 })
  const admin = adminClient()
  if (!admin) return NextResponse.json({ error: 'サーバーの設定が足りません' }, { status: 500 })
  return NextResponse.json(await runSync(admin))
}
