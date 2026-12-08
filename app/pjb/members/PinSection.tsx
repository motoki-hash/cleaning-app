'use client'

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { currentMemberName } from '@/lib/pjb/member'

type Status = { source: 'db' | 'env'; tableReady: boolean; updatedAt: string | null; updatedBy: string | null }

// PINの変更。いまのPINを入れた人だけが変えられる。PINそのものは保存されない（ハッシュだけ）。
// 変えても、すでにログインしている端末は、そのまま使える（使わないまま30日たつと、新しいPINで入り直し）。
export default function PinSection() {
  const [status, setStatus] = useState<Status | null>(null)
  const [loadErr, setLoadErr] = useState('')
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const token = async () => (await supabase.auth.getSession()).data.session?.access_token ?? ''
  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/pjb/pin', { headers: { Authorization: `Bearer ${await token()}` } })
      const j = await res.json()
      if (!res.ok) { setLoadErr(j.error || '状態を読み込めませんでした'); return }
      setStatus(j)
    } catch { setLoadErr('通信に失敗しました') }
  }, [])
  useEffect(() => { load() }, [load])

  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 6)
  const valid = /^\d{6}$/.test(cur) && /^\d{6}$/.test(next) && next === again

  const submit = async () => {
    setBusy(true); setMsg(null)
    try {
      const res = await fetch('/api/pjb/pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await token()}` },
        body: JSON.stringify({ current: cur, next, by: currentMemberName() ?? '' }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        const left = res.status === 401 && typeof j.remaining === 'number' ? `（あと${j.remaining}回でしばらく入力できなくなります）` : ''
        setMsg({ ok: false, text: `${j.error || '変更できませんでした'}${left}` })
      } else {
        setMsg({ ok: true, text: 'PINを変更しました。次にPINで入るときから、新しいPINを使います。' })
        setCur(''); setNext(''); setAgain(''); load()
      }
    } catch { setMsg({ ok: false, text: '通信に失敗しました' }) }
    setBusy(false)
  }

  const inp = 'w-full px-3 py-2 rounded-lg border border-slate-300 text-[16px] tracking-[0.4em] text-slate-900'
  return (
    <div className="mt-8 rounded-xl border border-slate-200 bg-white p-4">
      <div className="text-[14px] font-semibold text-slate-900">PINの変更</div>
      <p className="text-[12.5px] text-slate-500 mt-1 leading-relaxed">
        アプリに入るときの6桁のPINです。変えるには、いまのPINが必要です。
        すでにログインしている端末は、そのまま使えます（使わないまま30日たつと、新しいPINで入り直しになります）。
      </p>
      <p className="text-[12.5px] mt-2 text-slate-500">
        {loadErr ? <span className="text-rose-600">{loadErr}</span>
          : !status ? '読み込み中…'
          : status.source === 'db' ? `いまのPIN：アプリで設定したもの（${status.updatedAt ? new Date(status.updatedAt).toLocaleString('ja-JP') : ''}${status.updatedBy ? `　${status.updatedBy}` : ''}）`
          : 'いまのPIN：サーバーの環境変数で設定したもの（まだアプリでは変えていません）'}
      </p>
      {status && !status.tableReady ? (
        <p className="mt-3 text-[13px] text-slate-600">PINを変えるには、SQLパッチ045（<code className="text-[12.5px]">supabase-pj-budget-patch-045.sql</code>）を、Supabase の SQL Editor で実行してください。</p>
      ) : status && (
        <div className="mt-3 grid gap-2 max-w-xs">
          <label className="text-[12.5px] text-slate-600">いまのPIN<input type="password" inputMode="numeric" autoComplete="off" value={cur} onChange={e => setCur(digits(e.target.value))} className={inp} /></label>
          <label className="text-[12.5px] text-slate-600">新しいPIN（6桁の数字）<input type="password" inputMode="numeric" autoComplete="new-password" value={next} onChange={e => setNext(digits(e.target.value))} className={inp} /></label>
          <label className="text-[12.5px] text-slate-600">新しいPIN（もう一度）<input type="password" inputMode="numeric" autoComplete="new-password" value={again} onChange={e => setAgain(digits(e.target.value))} className={inp} /></label>
          {next.length === 6 && again.length === 6 && next !== again && <p className="text-[12.5px] text-rose-600">新しいPINが、一致していません</p>}
          <button onClick={submit} disabled={busy || !valid} className="mt-1 px-4 py-2 rounded-lg bg-blue-600 text-white text-[14px] font-medium disabled:opacity-40">{busy ? '変更中…' : 'PINを変更する'}</button>
          {msg && <p className={`text-[12.5px] ${msg.ok ? 'text-emerald-700' : 'text-rose-600'}`}>{msg.text}</p>}
        </div>
      )}
    </div>
  )
}
