import { NextResponse } from 'next/server'
import { MF_TOKEN_URL, adminClient, basicAuth, encrypt, mfEnv, missingEnv, readCookie, verifyState } from '@/lib/pjb/mfServer'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

// マネーフォワードで「許可」したあとに戻ってくる場所。認可コードをトークンに替えて、暗号化して保存する
export async function GET(req: Request) {
  const url = new URL(req.url)
  const back = (q: string) => {
    const r = NextResponse.redirect(new URL(`/pjb/mf?${q}`, url.origin))
    r.cookies.set('pjb_mf_v', '', { path: '/api/pjb/mf', maxAge: 0 })
    return r
  }
  if (missingEnv().length) return back('error=config')
  if (url.searchParams.get('error')) return back('error=denied')

  const code = url.searchParams.get('code') || ''
  const st = verifyState(url.searchParams.get('state') || '')
  const verifier = readCookie(req, 'pjb_mf_v')
  if (!code || !st || !verifier) return back('error=state')

  const e = mfEnv()
  const r = await fetch(MF_TOKEN_URL, {
    method: 'POST',
    headers: { Authorization: basicAuth(), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: e.redirectUri, code_verifier: verifier }),
  })
  if (!r.ok) return back(`error=token&status=${r.status}`)
  const t = await r.json() as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string }
  if (!t.access_token) return back('error=token')

  const admin = adminClient()
  if (!admin) return back('error=config')
  const { error } = await admin.from('pjb_mf_connection').upsert({
    id: 1, access_token_enc: encrypt(t.access_token), refresh_token_enc: t.refresh_token ? encrypt(t.refresh_token) : null,
    expires_at: t.expires_in ? new Date(Date.now() + t.expires_in * 1000).toISOString() : null,
    scope: t.scope ?? null, connected_by: st.by || null, connected_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  })
  if (error) return back('error=save')
  return back('connected=1')
}
