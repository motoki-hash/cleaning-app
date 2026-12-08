import { NextResponse } from 'next/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { checkPin, hashPin, loadPinConfig, weakPinReason } from '@/lib/pjb/pinServer'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// PINの状態の確認（GET）と、PINの変更（POST）。ログイン済みで、いまのPINを知っている人だけが変えられる。
//  - いまのPINの入力ミスは、ログインと同じ失敗回数の記録に数える（当てずっぽうで破られないように）
//  - 新しいPINはハッシュにして保存する（PINそのものは保存しない）

const IP_MAX_FAILS = 5
const IP_WINDOW_MIN = 15
const GLOBAL_MAX_FAILS = 30
const GLOBAL_WINDOW_MIN = 60

const fail = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ error, ...extra }, { status, headers: { 'Cache-Control': 'no-store' } })

function setup(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !service) return null
  return createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } })
}

// ログイン中の人だけ（アクセストークンで確認）
async function requireUser(req: Request, admin: SupabaseClient) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  if (!token) return false
  const { data, error } = await admin.auth.getUser(token)
  return !error && !!data.user
}

export async function GET(req: Request) {
  const admin = setup()
  if (!admin) return fail(500, 'サーバーの設定が未完了です')
  if (!(await requireUser(req, admin))) return fail(401, 'ログインが必要です')
  const cfg = await loadPinConfig(admin)
  if (cfg.source === 'error') return fail(500, `PINの設定を読み込めませんでした：${cfg.message}`)
  // 表が使えるか（パッチ045）も返す。ハッシュは返さない
  const probe = await admin.from('pjb_pin_config').select('id').limit(1)   // HEADだとエラーが見えないので、通常の読み取りで確かめる
  return NextResponse.json({
    source: cfg.source,
    tableReady: !probe.error,
    updatedAt: cfg.source === 'db' ? cfg.updatedAt : null,
    updatedBy: cfg.source === 'db' ? cfg.updatedBy : null,
  }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(req: Request) {
  const admin = setup()
  if (!admin) return fail(500, 'サーバーの設定が未完了です')
  if (!(await requireUser(req, admin))) return fail(401, 'ログインが必要です')

  let current = '', next = '', by = ''
  try {
    const b = await req.json()
    current = String(b?.current ?? ''); next = String(b?.next ?? ''); by = String(b?.by ?? '').slice(0, 60)
  } catch { /* 不正な入力は下で弾く */ }
  if (!/^\d{6}$/.test(current) || !/^\d{6}$/.test(next)) return fail(400, 'PINは6桁の数字で入力してください')
  if (current === next) return fail(400, '新しいPINが、いまのPINと同じです')
  const weak = weakPinReason(next)
  if (weak) return fail(400, weak)

  const cfg = await loadPinConfig(admin)
  if (cfg.source === 'error') return fail(500, `PINの設定を読み込めませんでした：${cfg.message}`)
  const probe = await admin.from('pjb_pin_config').select('id').limit(1)   // HEADだとエラーが見えないので、通常の読み取りで確かめる
  if (probe.error) return fail(500, 'PINを保存する準備ができていません（SQLパッチ045を実行してください）')

  // --- 失敗回数の制限（ログインと同じ記録を使う） ---
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || req.headers.get('x-real-ip') || 'unknown'
  const since = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
  const [ipRes, globalRes] = await Promise.all([
    admin.from('pjb_login_attempts').select('id', { count: 'exact', head: true }).eq('success', false).eq('ip', ip).gte('created_at', since(IP_WINDOW_MIN)),
    admin.from('pjb_login_attempts').select('id', { count: 'exact', head: true }).eq('success', false).gte('created_at', since(GLOBAL_WINDOW_MIN)),
  ])
  if (ipRes.error || globalRes.error) return fail(500, '確認の準備ができていません（SQLパッチ007を実行してください）')
  const ipFails = ipRes.count ?? 0
  if (ipFails >= IP_MAX_FAILS) return fail(429, `入力を間違えすぎました。${IP_WINDOW_MIN}分ほど待ってからお試しください`)
  if ((globalRes.count ?? 0) >= GLOBAL_MAX_FAILS) return fail(429, '現在、PINの確認が制限されています。しばらくしてからお試しください')

  const ok = checkPin(current, cfg, process.env.PJB_LOGIN_PIN)
  if (!ok) {
    await admin.from('pjb_login_attempts').insert({ ip, success: false })
    return fail(401, 'いまのPINが違います', { remaining: Math.max(0, IP_MAX_FAILS - (ipFails + 1)) })
  }

  const { hash, salt } = hashPin(next)
  const { error } = await admin.from('pjb_pin_config').upsert({ id: 1, pin_hash: hash, salt, updated_at: new Date().toISOString(), updated_by: by || null })
  if (error) return fail(500, `PINを保存できませんでした：${error.message}`)
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
}
