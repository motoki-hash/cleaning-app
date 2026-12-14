'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { displayNameOf } from '@/lib/pjb/periods'
import TopShell from '../components/TopShell'
import { supabase } from '@/lib/supabase'
import { formatDateTime, formatYen } from '@/lib/pjb/format'
import { suggestProjects } from '@/lib/pjb/mfMatch'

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

  const [syncing, setSyncing] = useState(false)
  const [inboxVersion, setInboxVersion] = useState(0)
  const runSync = async () => {
    setSyncing(true)
    const r = await fetch('/api/pjb/mf/sync', { method: 'POST', headers: await authHeader() })
    const j = await r.json().catch(() => ({ ok: false, note: '応答を読めませんでした' }))
    setSyncing(false)
    const base = j.note ?? j.error ?? '取り込めませんでした'
    setMsg({ tone: j.ok ? 'ok' : 'err', text: j.ok && j.sumMismatch ? `${base}／注意：税抜＋消費税が税込と合わない請求書が ${j.sumMismatch}件あります` : base })
    load(); setInboxVersion(v => v + 1)
  }

  const ready = st && st.missing.length === 0 && st.tableReady
  return (
    <TopShell active="mf">
      <div className="max-w-6xl mx-auto px-4 py-5 pb-24">
        <h1 className="text-[20px] font-semibold text-slate-900 mb-1">マネーフォワード クラウド請求書の連携</h1>
        <p className="text-[13px] text-slate-500 mb-4 max-w-3xl">マネーフォワード クラウド請求書で作った請求書を、アプリの売上請求に取り込むための設定です。請求書は「読むだけ」で、作成や変更はしません。</p>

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
              {st.connected && <button disabled={busy || syncing} onClick={runSync} className="px-3.5 py-1.5 rounded-md bg-emerald-600 text-white text-[13px] font-medium disabled:opacity-40">{syncing ? '取り込み中…' : '今すぐ取り込む'}</button>}
              {st.connected && <button disabled={busy} onClick={runProbe} className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-[13px] text-slate-700 hover:bg-slate-50">接続のテスト（項目だけ確認）</button>}
              {st.connected && <button disabled={busy} onClick={disconnect} className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-[13px] text-slate-700 hover:bg-slate-50">接続情報を削除</button>}
            </div>
          </div>
        )}

        {st?.connected && <Inbox version={inboxVersion} onMsg={setMsg} />}

        {probe && (
          <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between gap-2 mb-1">
              <div className="text-[13px] font-semibold text-slate-800">接続のテストの結果（項目の名前と件数だけ。請求書の中身は含みません）</div>
              <button onClick={() => { navigator.clipboard?.writeText(probe).then(() => setMsg({ tone: 'ok', text: '結果をコピーしました' })) }} className="shrink-0 px-2.5 py-1 rounded-md border border-slate-300 bg-white text-[12.5px] text-slate-700 hover:bg-slate-50">全部コピー</button>
            </div>
            <pre className="text-[11.5px] leading-snug bg-slate-50 rounded-md p-3 overflow-x-auto whitespace-pre-wrap">{probe}</pre>
          </div>
        )}

        <div className="mt-6 max-w-3xl rounded-xl border border-slate-200 bg-white p-4 text-[12.5px] text-slate-600 grid gap-1.5">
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


type Billing = { mf_id: string; billing_number: string; title: string; memo: string; note: string; partner_name: string; billing_date: string | null; amount_incl: number; payment_status: string; project_id: string | null; ignored: boolean; assign_source: string }
type ProjectLite = { id: string; name: string; period_no: number | null; period_label: string | null; business: string | null }

// 取り込み箱：請求書コードで案件が決まらなかった請求書。人が案件を選んで割り当てる（または「対象外」にする）
function Inbox({ version, onMsg }: { version: number; onMsg: (m: { tone: 'ok' | 'err'; text: string }) => void }) {
  const [rows, setRows] = useState<Billing[] | null>(null)
  const [projects, setProjects] = useState<ProjectLite[]>([])
  const [ready, setReady] = useState(true)
  const [view, setView] = useState<'inbox' | 'linked' | 'ignored'>('inbox')
  const [q, setQ] = useState('')
  const [limit, setLimit] = useState(30)
  const [pick, setPick] = useState<Record<string, string>>({})
  const [busyId, setBusyId] = useState<string | null>(null)
  const [onlySuggested, setOnlySuggested] = useState(false)

  const load = useCallback(async () => {
    const [b, p] = await Promise.all([
      supabase.from('pjb_mf_billings').select('mf_id, billing_number, title, memo, note, partner_name, billing_date, amount_incl, payment_status, project_id, ignored, assign_source').order('billing_date', { ascending: false, nullsFirst: false }).range(0, 999),
      supabase.from('pjb_projects').select('id, name, hotel_name, property_name, period_no, period_label, business').order('name').range(0, 999),
    ])
    if (b.error) { setReady(false); setRows([]); return }
    setReady(true); setRows((b.data || []) as Billing[]); setProjects((p.data || []) as ProjectLite[])
  }, [])
  useEffect(() => { load() }, [load, version])

  const label = (p: ProjectLite) => `${displayNameOf(p)}${p.period_label ? ` ${p.period_label}` : p.period_no ? ` ${p.period_no}期` : ''}`
  // 同じ取引先の請求書が、すでに入っている案件を、先頭の候補にする
  const candidates = useMemo(() => {
    const m = new Map<string, Set<string>>()
    for (const r of rows ?? []) if (r.project_id && r.partner_name) m.set(r.partner_name, (m.get(r.partner_name) ?? new Set()).add(r.project_id))
    return m
  }, [rows])

  // 件名・メモから、案件の候補を出す（自動では割り当てない。選ばれた状態で表示するだけ）
  const suggest = useMemo(() => {
    const m = new Map<string, string[]>()
    for (const r of rows ?? []) if (!r.project_id && !r.ignored) m.set(r.mf_id, suggestProjects(r, projects, candidates.get(r.partner_name)))
    return m
  }, [rows, projects, candidates])

  const act = async (mf_id: string, body: Record<string, unknown>, done: string) => {
    setBusyId(mf_id)
    const r = await fetch('/api/pjb/mf/assign', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await authHeader()) }, body: JSON.stringify({ mf_id, ...body }) })
    const j = await r.json().catch(() => ({}))
    setBusyId(null)
    if (!r.ok) { onMsg({ tone: 'err', text: j.error ?? '保存できませんでした' }); return }
    onMsg({ tone: 'ok', text: done }); load()
  }

  if (rows === null) return null
  if (!ready) return <div className="mt-4 text-[13px] rounded-md border border-amber-300 bg-amber-50 text-amber-900 px-3 py-2"><code className="px-1 bg-white rounded">supabase-pj-budget-patch-050.sql</code> を、PJ予算管理のSupabaseで実行してください。</div>

  const inbox = rows.filter(r => !r.project_id && !r.ignored)
  const ignored = rows.filter(r => r.ignored)
  const linked = rows.filter(r => r.project_id).length
  const linkedRows = rows.filter(r => r.project_id)
  const list = (view === 'inbox' ? inbox : view === 'linked' ? linkedRows : ignored).filter(r => (!q || `${r.partner_name} ${r.title} ${r.memo} ${r.billing_number}`.includes(q)) && (!(onlySuggested && view === 'inbox') || (suggest.get(r.mf_id)?.length ?? 0) > 0))

  return (
    <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-3 mb-2">
        <div className="text-[14px] font-semibold text-slate-800">取り込み箱</div>
        <div className="text-[12.5px] text-slate-500">案件に入った {linked}件／取り込み箱 {inbox.length}件／対象外 {ignored.length}件</div>
        <div className="ml-auto flex gap-1">
          {(['inbox', 'linked', 'ignored'] as const).map(v => <button key={v} onClick={() => { setView(v); setLimit(30) }} className={`px-2.5 py-1 rounded-md border text-[12.5px] ${view === v ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-300'}`}>{v === 'inbox' ? '取り込み箱' : v === 'linked' ? '案件に入った' : '対象外'}</button>)}
        </div>
      </div>
      <p className="text-[12px] text-slate-500 mb-2">請求書の「メモ」に、案件の請求書コード（売上請求の画面に出ます）を貼ると、自動で案件に入ります。コードがないものは、ここで案件を選んでください。</p>
      <div className="flex flex-wrap items-center gap-3 mb-2">
        <input value={q} onChange={e => { setQ(e.target.value); setLimit(30) }} placeholder="取引先・件名で絞り込む" className="w-full max-w-xs px-2 py-1.5 rounded-md border border-slate-300 text-[13px]" />
        {view === 'inbox' && <label className="flex items-center gap-1.5 text-[12.5px] text-slate-600"><input type="checkbox" checked={onlySuggested} onChange={e => { setOnlySuggested(e.target.checked); setLimit(30) }} />案件の候補がある請求書だけ（{inbox.filter(r => (suggest.get(r.mf_id)?.length ?? 0) > 0).length}件）</label>}
      </div>
      {list.length === 0 ? <div className="text-[13px] text-slate-400 py-4 text-center">{view === 'inbox' ? '取り込み箱は、空です' : view === 'linked' ? '案件に入った請求書は、まだありません' : '対象外の請求書は、ありません'}</div> : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-[12.5px]">
            <thead><tr className="text-slate-500 text-[12px] bg-slate-50">{['請求日', '取引先', '件名／メモ', '税込', '入金', '案件', ''].map(h => <th key={h} className="text-left font-medium px-2 py-1.5 whitespace-nowrap">{h}</th>)}</tr></thead>
            <tbody>
              {list.slice(0, limit).map(r => {
                const cand = candidates.get(r.partner_name)
                const sorted = cand ? [...projects.filter(p => cand.has(p.id)), ...projects.filter(p => !cand.has(p.id))] : projects
                const sg = suggest.get(r.mf_id) ?? []
                return (
                  <tr key={r.mf_id} className="border-t border-slate-100 align-top">
                    <td className="px-2 py-1.5 whitespace-nowrap">{r.billing_date ?? '—'}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap">{r.partner_name || '—'}</td>
                    <td className="px-2 py-1.5 max-w-[22rem] min-w-[12rem]"><div className="truncate" title={r.title}>{r.title || '（件名なし）'}</div>{r.memo && <div className="truncate text-slate-400" title={r.memo}>{r.memo}</div>}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">{formatYen(r.amount_incl)}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap">{r.payment_status === '入金済み' ? '入金済' : '未入金'}</td>
                    <td className="px-2 py-1.5">
                      {view === 'linked' ? (
                        <div className="min-w-[14rem]"><a href={`/pjb/${r.project_id}/recognition`} className="text-blue-600 hover:underline">{projects.find(p => p.id === r.project_id) ? label(projects.find(p => p.id === r.project_id)!) : '（案件）'}</a>
                          <div className="text-[11px] text-slate-400">{r.assign_source === 'manual' ? '人が割り当て' : '請求書コードで自動'}</div></div>
                      ) : view === 'inbox' ? (
                        <>
                        <select value={pick[r.mf_id] ?? sg[0] ?? ''} onChange={e => setPick({ ...pick, [r.mf_id]: e.target.value })} className="px-1.5 py-1 rounded-md border border-slate-300 text-[12.5px] bg-white w-64">
                          <option value="">案件を選ぶ</option>
                          {sg.length > 0 && <optgroup label="候補（件名・メモから）">{sg.map(id => projects.find(p => p.id === id)).filter((p): p is ProjectLite => !!p).map(p => <option key={p.id} value={p.id}>{label(p)}</option>)}</optgroup>}
                          {cand && <optgroup label="同じ取引先の請求書がある案件">{sorted.filter(p => cand.has(p.id) && !sg.includes(p.id)).map(p => <option key={p.id} value={p.id}>{label(p)}</option>)}</optgroup>}
                          <optgroup label="すべての案件">{sorted.filter(p => !cand?.has(p.id) && !sg.includes(p.id)).map(p => <option key={p.id} value={p.id}>{label(p)}</option>)}</optgroup>
                        </select>
                        {sg.length > 0 && !pick[r.mf_id] && <div className="text-[11px] text-sky-700 mt-0.5">候補を選んであります。合っているか確認してください{sg.length > 1 ? `（候補 ${sg.length}件）` : ''}</div>}
                        </>
                      ) : null}
                    </td>
                    <td className="px-2 py-1.5 whitespace-nowrap">
                      {view === 'linked' ? (
                        <button disabled={busyId === r.mf_id} onClick={() => { if (confirm('この案件から外して、取り込み箱に戻しますか？\n（メモに請求書コードが残っていると、次の取り込みで、また入ります）')) act(r.mf_id, { project_id: null }, '取り込み箱に戻しました') }} className="text-slate-400 hover:text-rose-600">外す</button>
                      ) : view === 'inbox' ? (<>
                        <button disabled={!(pick[r.mf_id] ?? sg[0]) || busyId === r.mf_id} onClick={() => act(r.mf_id, { project_id: pick[r.mf_id] ?? sg[0] }, '案件に割り当てました')} className="px-2.5 py-1 rounded-md bg-blue-600 text-white text-[12.5px] disabled:opacity-40 mr-1.5">割り当てる</button>
                        <button disabled={busyId === r.mf_id} onClick={() => act(r.mf_id, { ignored: true }, '対象外にしました')} className="text-slate-400 hover:text-rose-600">対象外</button>
                      </>) : <button disabled={busyId === r.mf_id} onClick={() => act(r.mf_id, { ignored: false }, '取り込み箱に戻しました')} className="text-blue-600 hover:underline">取り込み箱に戻す</button>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {list.length > limit && <button onClick={() => setLimit(limit + 50)} className="mt-2 text-[12.5px] text-blue-600 hover:underline">もっと見る（残り {list.length - limit}件）</button>}
        </div>
      )}
    </div>
  )
}
