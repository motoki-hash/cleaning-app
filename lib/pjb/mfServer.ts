import crypto from 'crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Next.js は、サーバーの読み取り（fetch）の結果を、ためて使い回すことがある。接続の状態やトークンは、常に最新を読む
export const noStoreFetch: typeof fetch = (input, init) => fetch(input, { ...init, cache: 'no-store' })

// マネーフォワード クラウド請求書との連携（サーバー側だけで使う）。
// ・Client Secret・トークンは、ブラウザに出さない。トークンは暗号化して保存する（API利用規約 第5条：APIキーの管理）
// ・使う権限（スコープ）は、請求書を「読む」ものだけ

export const MF_AUTHORIZE_URL = 'https://api.biz.moneyforward.com/authorize'
export const MF_TOKEN_URL = 'https://api.biz.moneyforward.com/token'
export const MF_SCOPE = 'mfc/invoice/data.read'
export const MF_API_BASE = 'https://invoice.moneyforward.com/api/v3'

export const mfEnv = () => ({
  clientId: process.env.MF_CLIENT_ID || '',
  clientSecret: process.env.MF_CLIENT_SECRET || '',
  encKey: process.env.MF_TOKEN_ENC_KEY || '',
  stateSecret: process.env.PJB_SESSION_SECRET || '',
  redirectUri: process.env.MF_REDIRECT_URI || 'https://bns-pj.vercel.app/api/pjb/mf/callback',
})

// 足りない設定の「名前」だけを返す（値は返さない）
export const missingEnv = (): string[] => {
  const e = mfEnv()
  const out: string[] = []
  if (!e.clientId) out.push('MF_CLIENT_ID')
  if (!e.clientSecret) out.push('MF_CLIENT_SECRET')
  if (!e.encKey || Buffer.from(e.encKey, 'base64').length !== 32) out.push('MF_TOKEN_ENC_KEY')
  if (!e.stateSecret) out.push('PJB_SESSION_SECRET')
  return out
}

export function adminClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, service = process.env.SUPABASE_SERVICE_ROLE_KEY
  return url && service ? createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: noStoreFetch } }) : null
}

// ログイン中の人だけ（ブラウザから送られたログインの証明を確かめる）。メールアドレスを返す
export async function requireUser(req: Request): Promise<{ email: string } | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  if (!url || !anon || !token) return null
  const c = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: noStoreFetch } })
  const { data } = await c.auth.getUser(token)
  return data?.user ? { email: data.user.email || '' } : null
}

// ---- 暗号化（AES-256-GCM）----
export function encrypt(plain: string): string {
  const key = Buffer.from(mfEnv().encKey, 'base64')
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return [iv, c.getAuthTag(), ct].map(b => b.toString('base64')).join('.')
}
export function decrypt(enc: string): string {
  const key = Buffer.from(mfEnv().encKey, 'base64')
  const [iv, tag, ct] = enc.split('.').map(s => Buffer.from(s, 'base64'))
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv)
  d.setAuthTag(tag)
  return Buffer.concat([d.update(ct), d.final()]).toString('utf8')
}

// ---- 認可の state（偽の戻りを防ぐ）と PKCE ----
const b64u = (b: Buffer) => b.toString('base64url')
export function signState(email: string): string {
  const payload = b64u(Buffer.from(JSON.stringify({ n: crypto.randomBytes(8).toString('hex'), exp: Date.now() + 10 * 60_000, by: email })))
  const sig = b64u(crypto.createHmac('sha256', mfEnv().stateSecret).update(payload).digest())
  return `${payload}.${sig}`
}
export function verifyState(state: string): { by: string } | null {
  const [payload, sig] = state.split('.')
  if (!payload || !sig) return null
  const want = b64u(crypto.createHmac('sha256', mfEnv().stateSecret).update(payload).digest())
  const a = Buffer.from(sig), b = Buffer.from(want)
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    return typeof p.exp === 'number' && p.exp > Date.now() ? { by: String(p.by || '') } : null
  } catch { return null }
}
export const newVerifier = () => b64u(crypto.randomBytes(32))
export const challengeOf = (v: string) => b64u(crypto.createHash('sha256').update(v).digest())

export const basicAuth = () => 'Basic ' + Buffer.from(`${mfEnv().clientId}:${mfEnv().clientSecret}`).toString('base64')

export function readCookie(req: Request, name: string): string | null {
  const m = (req.headers.get('cookie') || '').split(/;\s*/).find(c => c.startsWith(name + '='))
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null
}

// ---- 保存したトークンを使う（期限が近いときは、更新用の鍵で取り直して保存する）----
// アクセストークンの有効期限は1時間、更新用の鍵は540日（マネーフォワードの案内）
export type TokenResult = { ok: true; token: string; refreshed: boolean } | { ok: false; reason: 'not_connected' | 'refresh_failed' | 'config'; status?: number }

export async function getAccessToken(admin: SupabaseClient): Promise<TokenResult> {
  if (missingEnv().length) return { ok: false, reason: 'config' }
  const { data, error } = await admin.from('pjb_mf_connection').select('access_token_enc, refresh_token_enc, expires_at').eq('id', 1).maybeSingle()
  if (error || !data) return { ok: false, reason: 'not_connected' }
  const expiresAt = data.expires_at ? new Date(data.expires_at).getTime() : 0
  if (expiresAt - Date.now() > 120_000) return { ok: true, token: decrypt(data.access_token_enc), refreshed: false }

  if (!data.refresh_token_enc) return { ok: false, reason: 'refresh_failed' }
  const r = await fetch(MF_TOKEN_URL, {
    method: 'POST',
    headers: { Authorization: basicAuth(), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: decrypt(data.refresh_token_enc) }),
  })
  if (!r.ok) return { ok: false, reason: 'refresh_failed', status: r.status }
  const t = await r.json() as { access_token?: string; refresh_token?: string; expires_in?: number }
  if (!t.access_token) return { ok: false, reason: 'refresh_failed' }
  await admin.from('pjb_mf_connection').update({
    access_token_enc: encrypt(t.access_token),
    // 新しい更新用の鍵が返ってきたら入れ替える（返らなければ、今のものを使い続ける）
    ...(t.refresh_token ? { refresh_token_enc: encrypt(t.refresh_token) } : {}),
    expires_at: new Date(Date.now() + (t.expires_in ?? 3600) * 1000).toISOString(),
    updated_at: new Date().toISOString(),
  }).eq('id', 1)
  return { ok: true, token: t.access_token, refreshed: true }
}
