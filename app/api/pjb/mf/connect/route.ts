import { NextResponse } from 'next/server'
import { MF_AUTHORIZE_URL, MF_SCOPE, mfEnv, missingEnv, requireUser, signState, newVerifier, challengeOf } from '@/lib/pjb/mfServer'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

// マネーフォワードの「連携の許可」画面へ進むためのURLを作る（ログイン中の人だけ）
export async function POST(req: Request) {
  const miss = missingEnv()
  if (miss.length) return NextResponse.json({ error: 'サーバーの設定が未完了です', missing: miss }, { status: 500 })
  const user = await requireUser(req)
  if (!user) return NextResponse.json({ error: 'ログインが必要です' }, { status: 401 })

  const e = mfEnv()
  const verifier = newVerifier()
  const q = new URLSearchParams({
    response_type: 'code', client_id: e.clientId, redirect_uri: e.redirectUri, scope: MF_SCOPE,
    state: signState(user.email), code_challenge: challengeOf(verifier), code_challenge_method: 'S256',
  })
  const res = NextResponse.json({ url: `${MF_AUTHORIZE_URL}?${q.toString()}` }, { headers: { 'Cache-Control': 'no-store' } })
  res.cookies.set('pjb_mf_v', verifier, { httpOnly: true, secure: true, sameSite: 'lax', path: '/api/pjb/mf', maxAge: 600 })
  return res
}
