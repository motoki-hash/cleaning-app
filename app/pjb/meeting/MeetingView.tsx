'use client'

import { Fragment, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import {
  STALE_DAYS, cycleStart, isClosedStatus, isPendingKind, riskIsMajor, riskIsOverdue, riskNeedsDecision, riskKindLabel, severityRank,
  type Risk, type Meeting, type Decision,
} from '@/lib/pjb/meeting'
import type { Project } from '@/lib/pjb/types'
import { nameOf, SEV_CLS, kindCls, todayYmd, daysSince, md, type Row } from './shared'
import { buildSnapshot, worsenedSince, type Snapshot } from './snapshot'

type Tone = 'bad' | 'warn' | 'violet' | 'plain' | 'good'
const TONE_CLS: Record<Tone, string> = {
  bad: 'bg-rose-50 text-rose-700 border-rose-200',
  warn: 'bg-amber-50 text-amber-800 border-amber-200',
  violet: 'bg-violet-50 text-violet-700 border-violet-200',
  plain: 'bg-slate-50 text-slate-600 border-slate-200',
  good: 'bg-emerald-50 text-emerald-700 border-emerald-200',
}
const BAR_CLS: Record<Tone, string> = { bad: 'border-l-rose-500', warn: 'border-l-amber-400', violet: 'border-l-violet-400', plain: 'border-l-slate-300', good: 'border-l-emerald-400' }
type Flag = { t: string; tone: Tone }
type Item = { key: string; kind: 'risk' | 'project' | 'decision'; project: Project | null; risk: Risk | null; decision: Decision | null; text: string; flags: Flag[] }
type Section = { id: string; title: string; note: string; tone: Tone; items: Item[] }

const dt = (iso: string) => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` }

export default function MeetingView({ projects, scopedIds, rows, risks, riskCols, phase3, meetings, decisions, onChanged, onOpenRisk, onOpenProject }: {
  projects: Project[]; scopedIds: Set<string>; rows: Row[]; risks: Risk[]; riskCols: boolean; phase3: boolean
  meetings: Meeting[]; decisions: Decision[]; onChanged: () => void; onOpenRisk: (id: string) => void; onOpenProject: (id: string) => void
}) {
  const now = new Date()
  const today = todayYmd()
  const [author, setAuthor] = useState('')
  const [busy, setBusy] = useState(false)
  const [recording, setRecording] = useState<string | null>(null)   // 決定を記録しているアイテム（'new'＝案件を選んで追加）
  const [showDone, setShowDone] = useState(false)
  useEffect(() => { try { const a = localStorage.getItem('pjb-meeting-author'); if (a) setAuthor(a) } catch { /* 読めなくても動く */ } }, [])
  const rememberAuthor = () => { try { if (author.trim()) localStorage.setItem('pjb-meeting-author', author.trim()) } catch { /* 保存できなくても動く */ } }

  const active = meetings.find(m => !m.closed_at) ?? null
  const closed = useMemo(() => meetings.filter(m => m.closed_at), [meetings])
  const [baseId, setBaseId] = useState<string>('')
  const baseMeeting = closed.find(m => m.id === baseId) ?? closed[0] ?? null
  const [snap, setSnap] = useState<Snapshot | null>(null)
  useEffect(() => {
    let alive = true
    setSnap(null)
    if (!baseMeeting) return
    supabase.from('pjb_meetings').select('snapshot').eq('id', baseMeeting.id).single().then(({ data }) => {
      if (alive) setSnap((data?.snapshot as Snapshot | null) ?? null)
    })
    return () => { alive = false }
  }, [baseMeeting?.id])   // eslint-disable-line react-hooks/exhaustive-deps

  // 前回の会議の終了以降（会議がまだなければ、今週の区切り＝水曜18時以降）
  const since = baseMeeting?.closed_at ? new Date(baseMeeting.closed_at) : cycleStart(now)
  const projectById = useMemo(() => new Map(projects.map(p => [p.id, p])), [projects])

  const sections: Section[] = useMemo(() => {
    const scopedRisks = risks.filter(r => scopedIds.has(r.project_id))
    const open = scopedRisks.filter(r => !isClosedStatus(r.status))
    const scopedRows = rows.filter(r => scopedIds.has(r.p.id))
    const worse = snap ? worsenedSince(snap, scopedRows, scopedRisks, today) : { risk: new Map<string, string[]>(), project: new Map<string, string[]>() }
    const staleOf = (r: Risk) => daysSince(r.last_progress_at ?? r.created_at, now) ?? 0
    const isNew = (r: Risk) => new Date(r.created_at) > since
    const flagsOf = (r: Risk): Flag[] => {
      const f: Flag[] = []
      if (riskIsOverdue(r, today)) f.push({ t: `期限超過 ${daysSince(r.due_date, now) ?? 0}日`, tone: 'bad' })
      for (const w of worse.risk.get(r.id) ?? []) f.push({ t: `悪化：${w}`, tone: 'warn' })
      if (staleOf(r) >= STALE_DAYS) f.push({ t: `進展なし ${staleOf(r)}日`, tone: 'warn' })
      if (riskNeedsDecision(r)) f.push({ t: `判断待ち${r.decision_owner ? `（${r.decision_owner}）` : ''}`, tone: 'violet' })
      if (r.affects_open) f.push({ t: '開業に影響', tone: 'bad' })
      if (isNew(r)) f.push({ t: '新規', tone: 'plain' })
      return f
    }
    const ord = (a: Risk, b: Risk) => severityRank(a.severity ?? '') - severityRank(b.severity ?? '') || (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999')
    const used = new Set<string>()
    const take = (list: Risk[]) => list.filter(r => !used.has(r.id)).sort(ord).map(r => { used.add(r.id); return r })
    const riskItem = (r: Risk): Item => ({ key: `r:${r.id}`, kind: 'risk', project: projectById.get(r.project_id) ?? null, risk: r, decision: null, text: r.title, flags: flagsOf(r) })

    const major = take(open.filter(riskIsMajor)).map(riskItem)
    // 期限が過ぎた決定事項も、ここに出す
    const overdueDecisions: Item[] = decisions
      .filter(d => !d.done && !!d.due_date && d.due_date < today && (!d.project_id || scopedIds.has(d.project_id)))
      .map(d => ({ key: `d:${d.id}`, kind: 'decision' as const, project: d.project_id ? projectById.get(d.project_id) ?? null : null, risk: null, decision: d, text: d.decision, flags: [{ t: `決定事項の期限超過 ${daysSince(d.due_date, now) ?? 0}日`, tone: 'bad' as Tone }] }))
    const overdue = [...take(open.filter(r => riskIsOverdue(r, today))).map(riskItem), ...overdueDecisions]
    const worseItems: Item[] = [
      ...take(open.filter(r => worse.risk.has(r.id))).map(riskItem),
      ...scopedRows.filter(r => worse.project.has(r.p.id)).map(r => ({
        key: `p:${r.p.id}`, kind: 'project' as const, project: r.p, risk: null, decision: null,
        text: (worse.project.get(r.p.id) ?? []).join('／'), flags: [{ t: '案件の状態', tone: 'warn' as Tone }],
      })),
    ]
    const stale = take(open.filter(r => staleOf(r) >= STALE_DAYS)).map(riskItem)
    const decision = take(open.filter(riskNeedsDecision)).map(riskItem)
    const fresh = take(open.filter(isNew)).map(riskItem)
    const resolved = scopedRisks.filter(r => isClosedStatus(r.status) && !!r.resolved_at && new Date(r.resolved_at) > since).sort((a, b) => (b.resolved_at ?? '').localeCompare(a.resolved_at ?? ''))
      .map((r): Item => ({ key: `r:${r.id}`, kind: 'risk', project: projectById.get(r.project_id) ?? null, risk: r, decision: null, text: r.title, flags: [{ t: `解決 ${md(r.resolved_at!)}`, tone: 'good' }] }))

    return [
      { id: 'major', title: '重大リスク（S・A）', note: '未解決の、重要度がS・Aのもの', tone: 'bad' as Tone, items: major },
      { id: 'overdue', title: '期限超過', note: '期限を過ぎたリスクと、決定事項', tone: 'bad' as Tone, items: overdue },
      { id: 'worse', title: '前回会議から悪化', note: snap ? '重要度・期限・開業影響、案件の状態・OPEN見込み・予算が、前回より悪くなったもの' : '前回の会議のスナップショットがないため、まだ出せません', tone: 'warn' as Tone, items: worseItems },
      { id: 'stale', title: `${STALE_DAYS}日以上、進展のないもの`, note: '履歴の追記・内容の変更が、長い間ないリスク', tone: 'warn' as Tone, items: stale },
      { id: 'decision', title: '判断が必要な事項', note: 'GM・経営陣などの判断を待っているもの', tone: 'violet' as Tone, items: decision },
      { id: 'new', title: '新規', note: '前回の会議のあとに登録されたもの', tone: 'plain' as Tone, items: fresh },
      { id: 'resolved', title: '解決済み', note: '前回の会議のあとに解決・クローズしたもの', tone: 'good' as Tone, items: resolved },
    ].filter(s => s.items.length > 0)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [risks, rows, scopedIds, decisions, snap, projectById, since.getTime(), today])

  const openDecisions = decisions.filter(d => !d.done && (!d.project_id || scopedIds.has(d.project_id)))
  const thisMeeting = active ? decisions.filter(d => d.meeting_id === active.id).length : 0
  const shownDecisions = (showDone ? decisions : decisions.filter(d => !d.done)).filter(d => !d.project_id || scopedIds.has(d.project_id)).slice(0, 200)

  const start = async () => {
    setBusy(true); rememberAuthor()
    const { error } = await supabase.from('pjb_meetings').insert({ held_on: today, started_by: author.trim() })
    setBusy(false)
    if (error) { alert(`開始できませんでした：${error.message}`); return }
    onChanged()
  }
  const finish = async () => {
    if (!active) return
    if (!window.confirm(`この会議を終了し、いまの全案件・リスクの状態をスナップショットとして保存します。\nこの会議で記録した決定事項：${thisMeeting}件\nよろしいですか？`)) return
    setBusy(true)
    const { error } = await supabase.from('pjb_meetings').update({ closed_at: new Date().toISOString(), snapshot: buildSnapshot(rows, risks) }).eq('id', active.id)
    setBusy(false)
    if (error) { alert(`終了できませんでした：${error.message}`); return }
    setBaseId('')
    onChanged()
  }
  const cancel = async () => {
    if (!active || !window.confirm('この会議を取り消します（記録した決定事項は残ります）。よろしいですか？')) return
    const { error } = await supabase.from('pjb_meetings').delete().eq('id', active.id)
    if (error) { alert(`取り消せませんでした：${error.message}`); return }
    onChanged()
  }
  const toggleDone = async (d: Decision) => {
    const { error } = await supabase.from('pjb_meeting_decisions').update({ done: !d.done, done_at: d.done ? null : new Date().toISOString() }).eq('id', d.id)
    if (error) { alert(`更新できませんでした：${error.message}`); return }
    onChanged()
  }

  const chip = (f: Flag, i: number) => <span key={i} className={`inline-block px-1.5 py-0.5 rounded border text-[11px] whitespace-nowrap ${TONE_CLS[f.tone]}`}>{f.t}</span>

  if (!phase3) {
    return (
      <div className="rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-[13px] px-3 py-2.5 leading-relaxed">
        会議モードを使うには、Supabase の SQL Editor で <b>supabase-pj-budget-patch-039.sql</b> を実行してください（実行したら、このページを再読み込みします）。
      </div>
    )
  }

  return (
    <div>
      {/* 会議の開始・終了と、比べる相手 */}
      <div className="flex flex-wrap items-center gap-3 mb-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        {active ? (
          <>
            <span className="px-2 py-0.5 rounded border text-[12px] bg-emerald-50 text-emerald-700 border-emerald-200">会議中</span>
            <span className="text-[13px] text-slate-700">{dt(active.started_at)} 開始　この会議の決定事項 {thisMeeting}件</span>
            <button onClick={finish} disabled={busy} className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-[13px] disabled:opacity-40">会議を終了して、スナップショットを保存</button>
            <button onClick={cancel} className="text-[12.5px] text-slate-400 hover:text-rose-600">取り消す</button>
          </>
        ) : (
          <>
            <button onClick={start} disabled={busy} className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-[13px] disabled:opacity-40">会議を開始</button>
            <span className="text-[12.5px] text-slate-500">開始しなくても、決定事項は記録できます（会議とは紐づけずに残ります）</span>
          </>
        )}
        <label className="flex items-center gap-1.5 text-[12px] text-slate-500 ml-auto">入力した人
          <input value={author} onChange={e => setAuthor(e.target.value)} placeholder="名前" className="w-28 px-2 py-1.5 rounded-lg border border-slate-300 text-[13px] text-slate-800" />
        </label>
        <label className="flex items-center gap-1.5 text-[12px] text-slate-500">比べる会議
          <select value={baseMeeting?.id ?? ''} onChange={e => setBaseId(e.target.value)} disabled={closed.length === 0} className="px-2 py-1.5 rounded-lg border border-slate-300 bg-white text-[13px] text-slate-800">
            {closed.length === 0 && <option value="">まだありません</option>}
            {closed.map((m, i) => <option key={m.id} value={m.id}>{md(m.held_on)}{i === 0 ? '（前回）' : ''}</option>)}
          </select>
        </label>
      </div>
      <div className="text-[12.5px] text-slate-500 mb-3 leading-relaxed">
        {baseMeeting
          ? <>前回（{dt(baseMeeting.closed_at!)} 終了）以降の変化を出しています。{snap ? '' : 'この会議にはスナップショットがないため、「悪化」は出せません。'}</>
          : <>まだ終了した会議がないため、「新規」「解決済み」は、今週の区切り（{dt(since.toISOString())}）以降で見ています。「悪化」は、最初の会議を終えて、スナップショットが保存されてから出ます。</>}
      </div>

      {sections.length === 0 && (
        <div className="rounded-xl border border-slate-200 bg-white px-6 py-10 text-center text-[14px] text-slate-500">いま、優先して話す事項はありません。</div>
      )}

      <div className="space-y-4">
        {sections.map(sec => (
          <section key={sec.id} className={`bg-white rounded-xl border border-slate-200 border-l-4 ${BAR_CLS[sec.tone]} overflow-x-auto`}>
            <div className="flex items-baseline gap-3 px-4 pt-3 pb-2">
              <h2 className="text-[15px] font-semibold text-slate-900">{sec.title}</h2>
              <span className="text-[13px] font-semibold tabular-nums text-slate-700">{sec.items.length}件</span>
              <span className="text-[12px] text-slate-400">{sec.note}</span>
            </div>
            <table className="w-full text-[13px] min-w-[1100px]">
              <tbody>
                {sec.items.map(it => {
                  const r = it.risk
                  const p = it.project
                  const od = r ? riskIsOverdue(r, today) : !!it.decision?.due_date && it.decision.due_date < today
                  const owner = r?.owner ?? it.decision?.owner ?? p?.pm_name ?? ''
                  const due = r?.due_date ?? it.decision?.due_date ?? null
                  const click = () => { if (r) onOpenRisk(r.id); else if (p) onOpenProject(p.id) }
                  return (
                    <Fragment key={it.key}>
                      <tr onClick={click} className={`border-t border-slate-100 cursor-pointer hover:bg-slate-50 align-top ${r && isClosedStatus(r.status) ? 'text-slate-400' : ''}`}>
                        <td className="pl-4 pr-2 py-2.5 w-14">
                          {r ? <span className={`inline-block min-w-[26px] text-center px-1.5 py-0.5 rounded border text-[12px] font-semibold ${SEV_CLS[r.severity ?? ''] ?? SEV_CLS['']}`}>{r.severity || '–'}</span> : null}
                        </td>
                        <td className="px-3 py-2.5 w-[210px]"><div className="truncate max-w-[210px] text-slate-800" title={p ? nameOf(p) : ''}>{p ? nameOf(p) : '（案件なし）'}</div></td>
                        <td className="px-3 py-2.5">
                          <div className="flex items-start gap-1.5">
                            {r && <span className={`shrink-0 mt-0.5 px-1.5 py-0.5 rounded border text-[11px] ${kindCls(r.kind)}`}>{isPendingKind(r.kind) ? 'ペンディング' : riskKindLabel(r.kind)}</span>}
                            <span className="text-slate-900 leading-snug">{it.text}</span>
                          </div>
                          {it.flags.length > 0 && <div className="flex flex-wrap gap-1 mt-1">{it.flags.map(chip)}</div>}
                          {r && r.decision_needed?.trim() && <div className="mt-1 text-[12px] text-violet-700 whitespace-pre-wrap">判断事項：{r.decision_needed}</div>}
                        </td>
                        <td className="px-3 py-2.5 w-24 text-slate-700">{owner}</td>
                        <td className={`px-3 py-2.5 w-20 tabular-nums ${od ? 'text-rose-600 font-medium' : 'text-slate-600'}`}>{due ? due.slice(5).replace('-', '/') : ''}</td>
                        <td className="px-3 py-2.5 w-[240px] text-slate-600"><div className="line-clamp-2" title={r?.next_action}>{r?.next_action}</div></td>
                        <td className="px-3 py-2.5 w-[120px] text-right" onClick={e => e.stopPropagation()}>
                          {it.kind === 'decision' && it.decision
                            ? <button onClick={() => toggleDone(it.decision!)} className="px-2.5 py-1 rounded-lg border border-emerald-300 text-emerald-700 text-[12.5px] bg-white">完了にする</button>
                            : sec.id !== 'resolved' && <button onClick={() => setRecording(recording === it.key ? null : it.key)} className={`px-2.5 py-1 rounded-lg border text-[12.5px] ${recording === it.key ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'}`}>決定を記録</button>}
                        </td>
                      </tr>
                      {recording === it.key && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={7} className="px-4 py-3" onClick={e => e.stopPropagation()}>
                            <DecisionForm
                              project={p} risk={r} projects={projects} defaultOwner={r?.owner || p?.pm_name || ''} meetingId={active?.id ?? null}
                              riskCols={riskCols} author={author} onSaved={() => { setRecording(null); onChanged() }} onCancel={() => setRecording(null)} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </section>
        ))}
      </div>

      {/* 決定事項 */}
      <section className="mt-6 bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <div className="flex flex-wrap items-center gap-3 px-4 pt-3 pb-2">
          <h2 className="text-[15px] font-semibold text-slate-900">決定事項</h2>
          <span className="text-[13px] tabular-nums text-slate-700">未完了 {openDecisions.length}件{openDecisions.some(d => d.due_date && d.due_date < today) ? `（期限超過 ${openDecisions.filter(d => d.due_date && d.due_date < today).length}件）` : ''}</span>
          <button onClick={() => setShowDone(!showDone)} className="text-[12.5px] text-slate-500 underline">{showDone ? '完了したものを隠す' : '完了したものも表示'}</button>
          <button onClick={() => setRecording(recording === 'new' ? null : 'new')} className="ml-auto px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-[13px] text-slate-700 hover:bg-slate-50">決定事項を追加</button>
        </div>
        {recording === 'new' && (
          <div className="px-4 pb-3">
            <DecisionForm project={null} risk={null} projects={projects} defaultOwner="" meetingId={active?.id ?? null} riskCols={riskCols} author={author} pickProject
              onSaved={() => { setRecording(null); onChanged() }} onCancel={() => setRecording(null)} />
          </div>
        )}
        <table className="w-full text-[13px] min-w-[1000px]">
          <tbody>
            {shownDecisions.length === 0 && <tr><td className="px-4 py-6 text-center text-slate-400">記録された決定事項はありません</td></tr>}
            {shownDecisions.map(d => {
              const p = d.project_id ? projectById.get(d.project_id) : null
              const m = meetings.find(x => x.id === d.meeting_id)
              const od = !d.done && !!d.due_date && d.due_date < today
              return (
                <tr key={d.id} className={`border-t border-slate-100 align-top ${d.done ? 'text-slate-400' : ''}`}>
                  <td className="pl-4 pr-3 py-2.5"><div className={`whitespace-pre-wrap leading-snug ${d.done ? 'line-through' : 'text-slate-900'}`}>{d.decision}</div></td>
                  <td className="px-3 py-2.5 w-[210px]"><div className="truncate max-w-[210px]" title={p ? nameOf(p) : ''}>{p ? nameOf(p) : ''}</div></td>
                  <td className="px-3 py-2.5 w-24">{d.owner}</td>
                  <td className={`px-3 py-2.5 w-20 tabular-nums ${od ? 'text-rose-600 font-medium' : ''}`}>{d.due_date ? d.due_date.slice(5).replace('-', '/') : ''}{od && <span className="ml-1 text-[11px]">超過</span>}</td>
                  <td className="px-3 py-2.5 w-24 text-slate-400 text-[12px]">{m ? `${md(m.held_on)}の会議` : md(d.created_at)}</td>
                  <td className="px-3 py-2.5 w-[110px] text-right pr-4"><button onClick={() => toggleDone(d)} className="px-2.5 py-1 rounded-lg border border-slate-300 text-[12.5px] text-slate-700 bg-white hover:bg-slate-50">{d.done ? '未完了に戻す' : '完了にする'}</button></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </section>
    </div>
  )
}

// 決定事項を記録する。リスクについての決定なら、そのリスクの対応履歴にも残す
function DecisionForm({ project, risk, projects, defaultOwner, meetingId, riskCols, author, pickProject, onSaved, onCancel }: {
  project: Project | null; risk: Risk | null; projects: Project[]; defaultOwner: string; meetingId: string | null; riskCols: boolean; author: string
  pickProject?: boolean; onSaved: () => void; onCancel: () => void
}) {
  const [projectId, setProjectId] = useState(project?.id ?? '')
  const [text, setText] = useState('')
  const [owner, setOwner] = useState(defaultOwner)
  const [due, setDue] = useState('')
  const [settle, setSettle] = useState(!!risk?.decision_needed?.trim())   // 「判断が必要な事項」を、判断済みにする
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = 'px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-[13px] text-slate-800'

  const save = async () => {
    if (!text.trim()) { setError('決定事項を書いてください'); return }
    setBusy(true); setError('')
    const { error: e } = await supabase.from('pjb_meeting_decisions').insert({
      meeting_id: meetingId, project_id: projectId || null, risk_id: risk?.id ?? null, decision: text.trim(), owner: owner.trim(), due_date: due || null, author: author.trim(),
    })
    if (e) { setBusy(false); setError(`保存できませんでした：${e.message}`); return }
    if (risk && riskCols) {
      await supabase.from('pjb_risk_logs').insert({
        risk_id: risk.id, author: author.trim(), entry_type: '決定',
        body: `${text.trim()}${owner.trim() ? `　／責任者 ${owner.trim()}` : ''}${due ? `　／期限 ${due.replace(/-/g, '/')}` : ''}`,
      })
      const upd: Record<string, unknown> = { last_progress_at: new Date().toISOString() }
      if (settle && risk.decision_needed?.trim()) upd.decision_needed = ''
      await supabase.from('pjb_risks').update(upd).eq('id', risk.id)
    }
    setBusy(false)
    onSaved()
  }

  return (
    <div className="space-y-2">
      {pickProject && (
        <select value={projectId} onChange={e => setProjectId(e.target.value)} className={`${input} w-full max-w-[420px]`}>
          <option value="">案件を選ばない（全体の決定）</option>
          {projects.filter(p => p.status !== '完了').map(p => <option key={p.id} value={p.id}>{nameOf(p)}</option>)}
        </select>
      )}
      <textarea value={text} onChange={e => setText(e.target.value)} rows={2} placeholder="決定したこと（例：追加費用120万円を承認。施工店と12/15までに契約変更）" className={`${input} w-full leading-relaxed`} />
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-[12px] text-slate-500">責任者<input value={owner} onChange={e => setOwner(e.target.value)} className={`${input} w-28`} /></label>
        <label className="flex items-center gap-1.5 text-[12px] text-slate-500">期限<input type="date" value={due} onChange={e => setDue(e.target.value)} className={input} /></label>
        {risk?.decision_needed?.trim() && riskCols && (
          <label className="flex items-center gap-1.5 text-[12.5px] text-slate-600"><input type="checkbox" checked={settle} onChange={e => setSettle(e.target.checked)} />「判断が必要な事項」を、判断済みにする</label>
        )}
        <span className="text-[11.5px] text-slate-400">{meetingId ? 'いまの会議に記録します' : '会議は開始していません。会議とは紐づけずに記録します'}</span>
        <div className="ml-auto flex gap-2">
          <button onClick={onCancel} className="px-3 py-1.5 rounded-lg border border-slate-300 text-[13px] text-slate-600 bg-white">やめる</button>
          <button onClick={save} disabled={busy} className="px-4 py-1.5 rounded-lg bg-blue-600 text-white text-[13px] disabled:opacity-40">{busy ? '保存中…' : '記録する'}</button>
        </div>
      </div>
      {error && <div className="rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[12.5px] px-3 py-2">{error}</div>}
    </div>
  )
}
