'use client'

import { useCallback, useEffect, useState } from 'react'
import TopShell from '../components/TopShell'
import { supabase } from '@/lib/supabase'
import { formatDateTime } from '@/lib/pjb/format'

// マネーフォワード クラウド請求書との連携の状況と、許可・解除。
// 連携は「請求書を読むだけ」。取得した情報は、この会社の売上請求の管理にだけ使う（APIの利用規約に沿って）。

type Status = {
  missing: string[]; tableReady: boolean; connected: boolean
  diag?: { rowFound: boolean; dbError: string | null; supabaseHost: string; keyKind?: string; projectCount?: number | null; connCount?: number | null }
  info: { scope: string | null; connected_by: string | null; connected_at: string; expires_at: string | null; last_sync_at: string | null; last_sync_note: string | null } | null
}

const ERRORS: Record<string, string> = {
  config: 'サーバーの設定が足りません（下の「足りない設定」を確認してください）',
  denied: 'マネーフォワード側で、許可が取り消されました。もう一度やり直してください',
  state: '許可の手続きの途中で、時間切れか、別の画面から開かれたようです。もう一度「連携を許可する」から始めてください',
  token: 'マネーフォワードから、連携の鍵を受け取れませんでした。リダイレクトURIやクライアント認証方式の登録が合っているか確認してください',
  save: '連携の鍵を保存できませんでした。SQLパッチ049が実行されているか確認してください',
}

async function authHeader(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession()
  const t = data.session?.access_token
  return t ? { Authorization: `Bearer ${t}` } : {}
}

export default function MfPage() {
  const [st, setSt] = useState<Status | null>(null)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [probe, setProbe] = useState<string | null>(null)

  const load = useCallback(async () => {
    const r = await fetch('/api/pjb/mf/status', { headers: await authHeader(), cache: 'no-store' })
    if (r.ok) setSt(await r.json())
  }, [])
  useEffect(() => {
    load()
    const q = new URLSearchParams(window.location.search)
    if (q.get('connected')) setMsg({ tone: 'ok', text: 'マネーフォワードとの連携を許可しました' })
    else if (q.get('error')) setMsg({ tone: 'err', text: `${ERRORS[q.get('error') || ''] ?? '連携に失敗しました'}${q.get('status') ? `（応答 ${q.get('status')}）` : ''}` })
    if (q.toString()) window.history.replaceState(null, '', '/pjb/mf')
  }, [load])

  const connect = async () => {
    setBusy(true)
    const r = await fetch('/api/pjb/mf/connect', { method: 'POST', headers: await authHeader() })
    const j = await r.json().catch(() => ({}))
    if (!r.ok || !j.url) { setBusy(false); setMsg({ tone: 'err', text: j.missing?.length ? `足りない設定：${j.missing.join('、')}` : (j.error ?? '開始できませんでした') }); return }
    window.location.href = j.url
  }
  const disconnect = async () => {
    if (!confirm('アプリに保存している、マネーフォワードとの接続情報を削除しますか？\n（マネーフォワード側の連携の解除は、アプリポータルの「連携中アプリ」で行います）')) return
    setBusy(true)
    const r = await fetch('/api/pjb/mf/disconnect', { method: 'POST', headers: await authHeader() })
    setBusy(false)
    if (!r.ok) { setMsg({ tone: 'err', text: '削除できませんでした' }); return }
    setMsg({ tone: 'ok', text: '接続情報を削除しました' }); load()
  }

  // 接続のテスト：請求書の項目の名前・件数・状態の種類だけを表示する（請求書の中身は出さない）
  const runProbe = async () => {
    setBusy(true); setProbe(null)
    const r = await fetch('/api/pjb/mf/probe', { method: 'POST', headers: await authHeader() })
    const j = await r.json().catch(() => ({ error: '応答を読めませんでした' }))
    setBusy(false)
    setProbe(JSON.stringify(j, null, 2))
  }

  const ready = st && st.missing.length === 0 && st.tableReady
  return (
    <TopShell active="members">
      <div className="max-w-3xl mx-auto px-4 py-5 pb-24">
        <h1 className="text-[20px] font-semibold text-slate-900 mb-1">マネーフォワード クラウド請求書の連携</h1>
        <p className="text-[13px] text-slate-500 mb-4">マネーフォワード クラウド請求書で作った請求書を、アプリの売上請求に取り込むための設定です。請求書は「読むだけ」で、作成や変更はしません。</p>

        {msg && <div className={`mb-4 rounded-lg border px-3 py-2 text-[13px] ${msg.tone === 'ok' ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-rose-300 bg-rose-50 text-rose-800'}`}>{msg.text}</div>}

        {!st ? <p className="text-[13px] text-slate-400">読み込み中…</p> : (
          <div className="rounded-xl border border-slate-200 bg-white p-4 grid gap-3">
            {st.missing.length > 0 && (
              <div className="text-[13px] rounded-md border border-amber-300 bg-amber-50 text-amber-900 px-3 py-2">
                足りない設定：{st.missing.map(m => <code key={m} className="mx-1 px-1 bg-white rounded">{m}</code>)}
                <div className="text-[12px] mt-1">Vercelの環境変数に入れてください（値は、チャットなどに貼らないでください）。</div>
              </div>
            )}
            {!st.tableReady && <div className="text-[13px] rounded-md border border-amber-300 bg-amber-50 text-amber-900 px-3 py-2"><code className="px-1 bg-white rounded">supabase-pj-budget-patch-049.sql</code> を、PJ予算管理のSupabaseで実行してください。</div>}

            <div className="flex items-center gap-3">
              <span className={`text-[13px] px-2.5 py-0.5 rounded-full border ${st.connected ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-50 text-slate-600 border-slate-200'}`}>{st.connected ? '連携中' : '未連携'}</span>
              {st.info && <span className="text-[12.5px] text-slate-500">{formatDateTime(st.info.connected_at)}　{st.info.connected_by ?? ''}　権限：{st.info.scope ?? '—'}</span>}
            </div>
            {st.info?.last_sync_at && <div className="text-[12.5px] text-slate-500">最後の取り込み：{formatDateTime(st.info.last_sync_at)}　{st.info.last_sync_note ?? ''}</div>}

            {!st.connected && st.diag && <div className="text-[11.5px] text-slate-400">診断：行 {st.diag.rowFound ? 'あり' : 'なし'}／エラー {st.diag.dbError ?? 'なし'}／接続先 {st.diag.supabaseHost}／鍵 {st.diag.keyKind}／案件の表 {st.diag.projectCount ?? '—'}件／接続の表 {st.diag.connCount ?? '—'}件</div>}

            <div className="flex gap-2">
              <button disabled={!ready || busy} onClick={connect} className="px-3.5 py-1.5 rounded-md bg-blue-600 text-white text-[13px] font-medium disabled:opacity-40">{st.connected ? '連携をやり直す' : '連携を許可する（マネーフォワードへ移動）'}</button>
              {st.connected && <button disabled={busy} onClick={runProbe} className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-[13px] text-slate-700 hover:bg-slate-50">接続のテスト（項目だけ確認）</button>}
              {st.connected && <button disabled={busy} onClick={disconnect} className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-[13px] text-slate-700 hover:bg-slate-50">接続情報を削除</button>}
            </div>
          </div>
        )}

        {probe && (
          <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between gap-2 mb-1">
              <div className="text-[13px] font-semibold text-slate-800">接続のテストの結果（項目の名前と件数だけ。請求書の中身は含みません）</div>
              <button onClick={() => { navigator.clipboard?.writeText(probe).then(() => setMsg({ tone: 'ok', text: '結果をコピーしました' })) }} className="shrink-0 px-2.5 py-1 rounded-md border border-slate-300 bg-white text-[12.5px] text-slate-700 hover:bg-slate-50">全部コピー</button>
            </div>
            <pre className="text-[11.5px] leading-snug bg-slate-50 rounded-md p-3 overflow-x-auto whitespace-pre-wrap">{probe}</pre>
          </div>
        )}

        <div className="mt-6 rounded-xl border border-slate-200 bg-white p-4 text-[12.5px] text-slate-600 grid gap-1.5">
          <div className="text-[13px] font-semibold text-slate-800">利用規約に沿った使い方</div>
          <p>・読み取り専用の権限（<code className="px-1 bg-slate-100 rounded">mfc/invoice/data.read</code>）だけを使います。</p>
          <p>・取得した請求書の情報は、この会社の売上請求の管理にだけ使い、ほかの目的や、会社の外には出しません。</p>
          <p>・マネーフォワード側で請求書が変更・削除されたら、アプリ側の写しも、最新に合わせます。連携をやめたときは、取り込んだ情報を削除します。</p>
          <p>・取り込んだ請求書には、「マネーフォワード クラウド請求書から取得」と表示します。</p>
          <p>・クライアントの鍵と、受け取ったトークンは、サーバーの中だけで扱い、トークンは暗号化して保存します。</p>
          <p>・マネーフォワード側の毎日 1:00〜6:00 は、メンテナンスでAPIが使えないため、この時間には取りに行きません。</p>
        </div>
      </div>
    </TopShell>
  )
}
