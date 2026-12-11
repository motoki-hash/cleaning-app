import crypto from 'crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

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
  return url && service ? createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } }) : null
}

// ログイン中の人だけ（ブラウザから送られたログインの証明を確かめる）。メールアドレスを返す
export async function requireUser(req: Request): Promise<{ email: string } | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  if (!url || !anon || !token) return null
  const c = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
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
