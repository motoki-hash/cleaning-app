'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import {
  RISK_KINDS, RISK_STATUSES, SEVERITIES, SEVERITY_NOTE, RISK_CATEGORIES, isClosedStatus, riskKindLabel,
  type Risk, type RiskLog,
} from '@/lib/pjb/meeting'
import type { Project } from '@/lib/pjb/types'
import RiskTargets from './RiskTargets'
import { nameOf, SEV_CLS, kindCls, todayYmd, daysSince } from './shared'

type Draft = {
  title: string; kind: string; severity: string; category: string; status: string; owner: string; due_date: string; affects_open: boolean
  current_state: string; impact: string; response_policy: string; next_action: string; decision_needed: string; decision_owner: string
}
const LABEL: Record<keyof Draft, string> = {
  title: 'タイトル', kind: '区分', severity: '重要度', category: '分類', status: 'ステータス', owner: '責任者', due_date: '期限', affects_open: '開業への影響',
  current_state: '現状', impact: '影響範囲', response_policy: '対応方針', next_action: 'ネクストアクション', decision_needed: '判断が必要な事項', decision_owner: '判断者',
}
// パッチ037の前でも保存できる項目
const BASIC: Array<keyof Draft> = ['title', 'kind', 'status', 'owner', 'due_date']

const draftOf = (r: Risk | null, project?: Project): Draft => ({
  title: r?.title ?? '', kind: r?.kind ?? '将来リスク', severity: r?.severity ?? '', category: r?.category ?? '', status: r?.status ?? '対応中',
  owner: r?.owner ?? project?.pm_name ?? '', due_date: r?.due_date ?? '', affects_open: !!r?.affects_open,
  current_state: r?.current_state ?? '', impact: r?.impact ?? '', response_policy: r?.response_policy ?? '', next_action: r?.next_action ?? '',
  decision_needed: r?.decision_needed ?? '', decision_owner: r?.decision_owner ?? '',
})

const fmtDt = (iso: string) => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }

export default function RiskDrawer({ risk, projects, defaultProjectId, initialTitle, full, onChanged, onCreated, onClose }: {
  risk: Risk | null            // null＝新規登録
  projects: Project[]
  defaultProjectId?: string
  initialTitle?: string        // 新規のとき、タイトルに入れておく文（自動検知から登録するとき）
  full: boolean                // false＝パッチ037の前（基本の項目だけ）
  onChanged: () => void
  onCreated: (id: string) => void
  onClose: () => void
}) {
  const [projectId, setProjectId] = useState(risk?.project_id ?? defaultProjectId ?? '')
  const project = projects.find(p => p.id === projectId)
  const [d, setD] = useState<Draft>(() => ({ ...draftOf(risk, projects.find(p => p.id === (risk?.project_id ?? defaultProjectId))), ...(!risk && initialTitle ? { title: initialTitle } : {}) }))
  const [author, setAuthor] = useState('')
  const [memo, setMemo] = useState('')
  const [logs, setLogs] = useState<RiskLog[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { try { const a = localStorage.getItem('pjb-meeting-author'); if (a) setAuthor(a) } catch { /* 読めなくても動く */ } }, [])

  const loadLogs = useCallback(async () => {
    if (!risk || !full) return
    const { data } = await supabase.from('pjb_risk_logs').select('*').eq('risk_id', risk.id).order('logged_at', { ascending: false })
    setLogs((data || []) as RiskLog[])
  }, [risk, full])
  useEffect(() => { loadLogs() }, [loadLogs])

  const base = useMemo(() => draftOf(risk, project), [risk, project])
  const keys = (full ? Object.keys(LABEL) : BASIC) as Array<keyof Draft>
  const changed = risk ? keys.filter(k => d[k] !== base[k]) : []
  const dirty = risk ? changed.length > 0 : true
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD(prev => ({ ...prev, [k]: v }))

  const rememberAuthor = () => { try { if (author.trim()) localStorage.setItem('pjb-meeting-author', author.trim()) } catch { /* 保存できなくても動く */ } }
  const addLog = async (riskId: string, entry_type: string, body: string, before_value = '', after_value = '') => {
    if (!full) return
    await supabase.from('pjb_risk_logs').insert({ risk_id: riskId, author: author.trim(), entry_type, body, before_value, after_value })
  }

  const payloadOf = (src: Draft) => {
    const out: Record<string, unknown> = {}
    for (const k of keys) out[k] = k === 'due_date' ? (src.due_date || null) : src[k]
    return out
  }

  const save = async (override: Partial<Draft> = {}, note = '') => {
    const next = { ...d, ...override }
    if (!next.title.trim()) { setError('タイトルを書いてください'); return }
    if (!risk && !projectId) { setError('案件を選んでください'); return }
    setBusy(true); setError(''); rememberAuthor()
    const now = new Date().toISOString()
    if (!risk) {
      const row: Record<string, unknown> = { project_id: projectId, ...payloadOf({ ...next, title: next.title.trim() }) }
      if (full) { row.registered_on = todayYmd(); row.last_progress_at = now }
      if (isClosedStatus(next.status)) row.resolved_at = now
      const { data, error: e } = await supabase.from('pjb_risks').insert(row).select('id').single()
      if (e || !data) { setBusy(false); setError(`保存できませんでした：${e?.message ?? ''}`); return }
      await addLog(data.id, '登録', next.title.trim())
      setBusy(false); onChanged(); onCreated(data.id)
      return
    }
    const upd: Record<string, unknown> = payloadOf({ ...next, title: next.title.trim() })
    const diff = keys.filter(k => next[k] !== base[k])
    if (isClosedStatus(next.status) !== isClosedStatus(base.status)) upd.resolved_at = isClosedStatus(next.status) ? now : null
    if (full && diff.length > 0) upd.last_progress_at = now
    const { error: e } = await supabase.from('pjb_risks').update(upd).eq('id', risk.id)
    if (e) { setBusy(false); setError(`保存できませんでした：${e.message}`); return }
    setD(next)
    // 履歴：大事な項目は1つずつ、そのほかは「内容更新」にまとめる
    const special: Array<[keyof Draft, string]> = [['status', '状態変更'], ['severity', '重要度変更'], ['due_date', '期限変更'], ['owner', '担当変更']]
    for (const [k, type] of special) {
      if (!diff.includes(k)) continue
      const closing = k === 'status' && isClosedStatus(next.status) && !isClosedStatus(base.status)
      await addLog(risk.id, closing ? '解決' : type, closing ? (note || `${next.status}にしました`) : '', String(base[k] || '（なし）'), String(next[k] || '（なし）'))
    }
    const others = diff.filter(k => !special.some(([s]) => s === k))
    if (others.length > 0) await addLog(risk.id, '内容更新', others.map(k => LABEL[k]).join('、'))
    setBusy(false); onChanged(); loadLogs()
  }

  const addMemo = async () => {
    if (!risk || !memo.trim()) return
    setBusy(true); rememberAuthor()
    await addLog(risk.id, 'メモ', memo.trim())
    await supabase.from('pjb_risks').update({ last_progress_at: new Date().toISOString() }).eq('id', risk.id)
    setMemo(''); setBusy(false); onChanged(); loadLogs()
  }

  const remove = async () => {
    if (!risk || !window.confirm(`「${risk.title}」を削除します（対応履歴も消えます）。よろしいですか？`)) return
    const { error: e } = await supabase.from('pjb_risks').delete().eq('id', risk.id)
    if (e) { alert(`削除できませんでした：${e.message}`); return }
    onChanged(); onClose()
  }

  const overdue = !!d.due_date && d.due_date < todayYmd() && !isClosedStatus(d.status)
  const closed = isClosedStatus(d.status)
  const input = 'mt-1 w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-[13px] text-slate-800'
  const ta = (k: keyof Draft, rows: number, ph: string) => (
    <textarea value={d[k] as string} onChange={e => set(k, e.target.value as never)} rows={rows} placeholder={ph} className={`${input} leading-relaxed`} />
  )

  return (
    <div data-meeting-panel className="print:hidden fixed top-0 right-0 bottom-0 z-50 w-full sm:w-[520px] bg-white border-l border-slate-200 shadow-2xl overflow-y-auto">
      <div className="sticky top-0 z-10 bg-white border-b border-slate-100 px-4 py-3 flex items-start gap-2">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-1.5">
            <span className={`shrink-0 px-1.5 py-0.5 rounded border text-[12px] font-semibold ${SEV_CLS[d.severity] ?? SEV_CLS['']}`}>{d.severity || '未評価'}</span>
            <span className={`shrink-0 px-1.5 py-0.5 rounded border text-[11px] ${kindCls(d.kind)}`}>{riskKindLabel(d.kind)}</span>
            {closed && <span className="shrink-0 px-1.5 py-0.5 rounded border text-[11px] bg-emerald-50 text-emerald-700 border-emerald-200">{d.status}</span>}
          </div>
          <div className="text-[15px] font-semibold text-slate-900 leading-snug mt-1 break-words">{d.title || (risk ? risk.title : '新しいリスク・ペンディング')}</div>
          <div className="text-[12px] text-slate-500 mt-0.5">{project ? nameOf(project) : '案件を選んでください'}{risk?.registered_on ? `　登録 ${risk.registered_on.replace(/-/g, '/')}` : ''}</div>
        </div>
        <button onClick={onClose} className="px-2.5 py-1 rounded-lg border border-slate-200 text-[13px] text-slate-600 hover:bg-slate-50 shrink-0">閉じる（Esc）</button>
      </div>

      <div className="px-4 py-4 space-y-5">
        {!full && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-[12.5px] px-3 py-2 leading-relaxed">
            重要度・現状・対応方針・対応履歴などの項目は、<b>supabase-pj-budget-patch-037.sql</b> を実行すると使えます。いまは基本の項目だけ保存できます。
          </div>
        )}

        {!risk && (
          <label className="block text-[12px] text-slate-500">案件
            <select value={projectId} onChange={e => { setProjectId(e.target.value); const p = projects.find(x => x.id === e.target.value); if (p && !d.owner) set('owner', p.pm_name || '') }} className={input}>
              <option value="">選んでください</option>
              {projects.filter(p => p.status !== '完了' || p.id === projectId).map(p => <option key={p.id} value={p.id}>{nameOf(p)}</option>)}
            </select>
          </label>
        )}

        <section className="space-y-3">
          <div className="text-[13px] font-medium text-slate-800">最新の状況</div>
          <label className="block text-[12px] text-slate-500">タイトル
            <input value={d.title} onChange={e => set('title', e.target.value)} placeholder="例：外壁の色の是正。12月中に施工" className={input} />
          </label>

          <div>
            <div className="text-[12px] text-slate-500 mb-1">区分</div>
            <div className="flex flex-wrap gap-1.5">
              {(RISK_KINDS as readonly string[]).concat(d.kind === 'リスク' ? ['リスク'] : []).map(k => (
                <button key={k} onClick={() => set('kind', k)} className={`px-3 py-1.5 rounded-lg border text-[13px] ${d.kind === k ? `${kindCls(k)} font-semibold` : 'bg-white text-slate-500 border-slate-300'}`}>{riskKindLabel(k)}</button>
              ))}
            </div>
          </div>

          {full && (
            <div>
              <div className="text-[12px] text-slate-500 mb-1">重要度</div>
              <div className="flex flex-wrap gap-1.5">
                {(SEVERITIES as readonly string[]).map(s => (
                  <button key={s} onClick={() => set('severity', d.severity === s ? '' : s)} title={SEVERITY_NOTE[s]} className={`w-10 py-1.5 rounded-lg border text-[13px] font-semibold ${d.severity === s ? SEV_CLS[s] : 'bg-white text-slate-500 border-slate-300'}`}>{s}</button>
                ))}
                <span className="text-[12px] text-slate-400 self-center ml-1">{d.severity ? SEVERITY_NOTE[d.severity] : '未評価（もう一度押すと、未評価に戻ります）'}</span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className="text-[12px] text-slate-500">ステータス
              <select value={d.status} onChange={e => set('status', e.target.value)} className={input}>
                {RISK_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            {full ? (
              <label className="text-[12px] text-slate-500">分類
                <select value={d.category} onChange={e => set('category', e.target.value)} className={input}>
                  <option value="">未選択</option>
                  {RISK_CATEGORIES.concat(d.category && !(RISK_CATEGORIES as readonly string[]).includes(d.category) ? [d.category as never] : []).map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
            ) : <span />}
            <label className="text-[12px] text-slate-500">責任者
              <input value={d.owner} onChange={e => set('owner', e.target.value)} className={input} />
            </label>
            <label className="text-[12px] text-slate-500">期限{overdue && <span className="ml-1.5 text-rose-600 font-medium">超過</span>}
              <input type="date" value={d.due_date} onChange={e => set('due_date', e.target.value)} className={`${input} ${overdue ? 'border-rose-300 text-rose-700' : ''}`} />
            </label>
          </div>

          {full && (
            <>
              <label className="flex items-center gap-2 text-[13px] text-slate-700">
                <input type="checkbox" checked={d.affects_open} onChange={e => set('affects_open', e.target.checked)} />
                開業に影響する（「開業遅延リスク」の判定に使います）
              </label>
              <label className="block text-[12px] text-slate-500">現状{ta('current_state', 3, '今どうなっているか')}</label>
              <label className="block text-[12px] text-slate-500">影響範囲{ta('impact', 2, '何に、どれくらい響くか（工期・予算・ほかの案件など）')}</label>
              <label className="block text-[12px] text-slate-500">対応方針{ta('response_policy', 2, 'どう対応するか')}</label>
              <label className="block text-[12px] text-slate-500">ネクストアクション{ta('next_action', 2, '次にやること（誰が・いつまでに）')}</label>
              <div className="rounded-lg border border-violet-200 bg-violet-50/40 px-3 py-2.5 space-y-2">
                <label className="block text-[12px] text-slate-600">判断が必要な事項（書くと「判断待ち」になります）{ta('decision_needed', 2, '例：追加費用120万円の承認')}</label>
                <label className="block text-[12px] text-slate-600">判断者
                  <input value={d.decision_owner} onChange={e => set('decision_owner', e.target.value)} placeholder="GM／MG／経営陣など" className={input} />
                </label>
              </div>
            </>
          )}

          {error && <div className="rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[12.5px] px-3 py-2">{error}</div>}
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-[12px] text-slate-500">入力した人
              <input value={author} onChange={e => setAuthor(e.target.value)} placeholder="名前" className="w-28 px-2 py-1.5 rounded-lg border border-slate-300 text-[13px] text-slate-800" />
            </label>
            <div className="ml-auto flex gap-2">
              {risk && !closed && <button onClick={() => save({ status: '解決' })} disabled={busy} className="px-3 py-2 text-[13px] rounded-lg border border-emerald-300 text-emerald-700 bg-white disabled:opacity-40">解決にする</button>}
              {risk && closed && <button onClick={() => save({ status: '対応中' })} disabled={busy} className="px-3 py-2 text-[13px] rounded-lg border border-slate-300 text-slate-600 bg-white disabled:opacity-40">再開する</button>}
              <button onClick={() => save()} disabled={busy || !dirty} className="px-4 py-2 text-[13.5px] rounded-lg bg-blue-600 text-white disabled:opacity-40">{busy ? '保存中…' : risk ? '変更を保存' : '登録する'}</button>
            </div>
          </div>
          {risk && changed.length > 0 && <div className="text-[11.5px] text-slate-400">未保存の変更：{changed.map(k => LABEL[k]).join('、')}</div>}
        </section>

        {risk && full && <RiskTargets riskId={risk.id} projectId={risk.project_id} />}

        {risk && full && (
          <section>
            <div className="text-[13px] font-medium text-slate-800 mb-2">対応履歴（追記のみ）</div>
            <div className="flex gap-2 mb-3">
              <textarea value={memo} onChange={e => setMemo(e.target.value)} rows={2} placeholder="経過・やりとりをメモ（保存すると、進展ありとして扱います）" className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-[13px] leading-relaxed" />
              <button onClick={addMemo} disabled={busy || !memo.trim()} className="self-end px-3 py-2 text-[13px] rounded-lg bg-slate-900 text-white disabled:opacity-40">追記</button>
            </div>
            {logs.length === 0 && <div className="text-[12.5px] text-slate-400">まだ履歴がありません</div>}
            <div className="space-y-2.5">
              {logs.map(l => (
                <div key={l.id} className="border-l-2 border-slate-200 pl-3">
                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-slate-500">
                    <span className="tabular-nums">{fmtDt(l.logged_at)}</span>
                    <span className="px-1.5 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-600">{l.entry_type}</span>
                    {l.author && <span className="text-slate-400">{l.author}</span>}
                  </div>
                  {(l.before_value || l.after_value) && <div className="text-[13px] text-slate-800 mt-0.5">{l.before_value}<span className="mx-1 text-slate-400">→</span>{l.after_value}</div>}
                  {l.body && <div className="text-[13px] text-slate-800 whitespace-pre-wrap mt-0.5 leading-relaxed">{l.body}</div>}
                </div>
              ))}
            </div>
          </section>
        )}

        {risk && (
          <div className="flex items-center justify-between pt-1 border-t border-slate-100">
            <span className="text-[11.5px] text-slate-400">{full && risk.last_progress_at ? `最後の進展：${daysSince(risk.last_progress_at) ?? 0}日前` : ''}</span>
            <button onClick={remove} className="text-[12.5px] text-slate-400 hover:text-rose-600">このリスクを削除</button>
          </div>
        )}
      </div>
    </div>
  )
}
