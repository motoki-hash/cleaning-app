'use client'

import { Fragment, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import TopShell from '../components/TopShell'
import { periodLabelOf } from '@/lib/pjb/periods'
import { normalizeBusiness, BUSINESSES, UNCLASSIFIED } from '@/lib/pjb/constants'
import {
  PHASES, HEALTHS, RISK_KINDS, RISK_STATUSES, phaseIndex, freshnessOf, ageLabel, openDateOf, daysUntil, fmtYmdJa, cycleStart,
  useMeetingData, MEETING_MODES, type Freshness, type Risk, type StatusUpdate,
} from '@/lib/pjb/meeting'
import type { Project } from '@/lib/pjb/types'

const STATUS_CHIPS = ['進行中', '未着手', '保留', '完了'] as const
const HEALTH_CLS: Record<string, string> = {
  順調: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  注意: 'bg-amber-50 text-amber-800 border-amber-200',
  遅れ: 'bg-rose-50 text-rose-700 border-rose-200',
}
const FRESH_CLS: Record<Freshness | 'na', string> = {
  na: 'bg-slate-50 text-slate-500 border-slate-200',
  fresh: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  stale: 'bg-amber-50 text-amber-800 border-amber-200',
  due: 'bg-rose-50 text-rose-700 border-rose-200',
  none: 'bg-rose-50 text-rose-700 border-rose-200',
}
const BIZ_COLOR: Record<string, string> = { 'illi Stays & Hotels': '#008CE3', 'Kyo Residence': '#796EFF', 'Setup Office': '#059669' }
const nameOf = (p: Project) => `${p.name}${periodLabelOf(p) ? ` ${periodLabelOf(p)}` : ''}`
const md = (iso: string) => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()}` }

export default function MeetingPage() {
  const { ready, projects, updates, risks, autoBy, loading, reload } = useMeetingData()
  const [statuses, setStatuses] = useState<string[]>(['進行中'])
  const [business, setBusiness] = useState('all')
  const [pm, setPm] = useState('all')
  const [onlyStale, setOnlyStale] = useState(false)
  const [showRisks, setShowRisks] = useState(true)   // 画面共有で、開かなくても、リスクが読めるように
  const [openId, setOpenId] = useState<string | null>(null)
  const now = new Date()

  const lastBy = useMemo(() => {
    const m = new Map<string, StatusUpdate>()
    for (const u of updates) if (!m.has(u.project_id)) m.set(u.project_id, u)   // updatesは新しい順
    return m
  }, [updates])
  const openRisks = useMemo(() => risks.filter(r => r.status !== '解決'), [risks])
  const riskCount = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of openRisks) m.set(r.project_id, (m.get(r.project_id) ?? 0) + 1)
    return m
  }, [openRisks])

  const businesses = useMemo(() => Array.from(new Set(projects.map(p => normalizeBusiness(p.business)))), [projects])
  const pms = useMemo(() => Array.from(new Set(projects.map(p => p.pm_name || '').filter(Boolean))), [projects])

  // 会議の対象：「追わない」は出さない／「いつも追う」は出す／自動なら、選んだ状態の案件と、リスクが開いている完了の案件
  const hasOpenRisk = useMemo(() => new Set(openRisks.map(r => r.project_id)), [openRisks])
  const inScope = (p: Project) => {
    if (p.meeting_mode === 'off') return false
    if (p.meeting_mode === 'on') return true
    return statuses.includes(p.status) || (p.status === '完了' && hasOpenRisk.has(p.id))
  }

  const sections = useMemo(() => {
    const list = projects.filter(p => inScope(p)
      && (business === 'all' || normalizeBusiness(p.business) === business)
      && (pm === 'all' || (pm === '__none' ? !p.pm_name : p.pm_name === pm)))
    const withInfo = list.map(p => {
      const last = lastBy.get(p.id) ?? null
      // 完了した案件は、毎週の更新は求めない（リスクがあるから出ているだけ）
      const fresh: Freshness | 'na' = p.status === '完了' ? 'na' : freshnessOf(last?.created_at ?? null, now)
      return { p, last, fresh, open: openDateOf(p, autoBy.get(p.id)?.openWeek) }
    })
    const filtered = onlyStale ? withInfo.filter(r => r.fresh !== 'fresh' && r.fresh !== 'na') : withInfo
    // 事業ごとにまとめる。同じ案件の期（group_idが同じ）は、続けて並べる。案件どうしは、OPEN予定の早い順
    const sections = [...BUSINESSES, UNCLASSIFIED].map(name => {
      const inBiz = filtered.filter(r => normalizeBusiness(r.p.business) === name)
      const units = new Map<string, typeof inBiz>()
      for (const r of inBiz) {
        const key = r.p.group_id ?? r.p.id
        units.set(key, [...(units.get(key) ?? []), r])
      }
      const time = (r: { open: ReturnType<typeof openDateOf> }) => (r.open ? r.open.date.getTime() : Infinity)
      const unitList = Array.from(units.values())
        .map(u => u.sort((a, b) => (a.p.period_no ?? 99) - (b.p.period_no ?? 99) || time(a) - time(b)))
        .sort((a, b) => Math.min(...a.map(time)) - Math.min(...b.map(time)) || a[0].p.name.localeCompare(b[0].p.name, 'ja'))
      return { name, units: unitList, rows: unitList.flat() }
    }).filter(sec => sec.rows.length > 0)
    return sections
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, statuses, business, pm, onlyStale, lastBy, autoBy, hasOpenRisk])

  const target = projects.filter(p => inScope(p))
  const needUpdate = target.filter(p => p.status !== '完了')
  const freshN = needUpdate.filter(p => freshnessOf(lastBy.get(p.id)?.created_at ?? null, now) === 'fresh').length
  const lateN = target.filter(p => lastBy.get(p.id)?.health === '遅れ').length
  const openProject = openId ? projects.find(p => p.id === openId) ?? null : null

  // 詳細パネルの外側を押したら閉じる
  useEffect(() => {
    if (!openId) return
    let downInside = false
    const inPanel = (t: EventTarget | null) => t instanceof Element && !!t.closest('[data-meeting-panel]')
    const onDown = (e: MouseEvent) => { downInside = inPanel(e.target) }
    const onClick = (e: MouseEvent) => { if (!downInside && !inPanel(e.target)) setOpenId(null) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpenId(null) }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('click', onClick, true)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('mousedown', onDown, true); window.removeEventListener('click', onClick, true); window.removeEventListener('keydown', onKey) }
  }, [openId])

  const renderRow = ({ p, last, fresh, open }: { p: Project; last: StatusUpdate | null; fresh: Freshness | 'na'; open: ReturnType<typeof openDateOf> }, inGroup: boolean) => {
    const auto = autoBy.get(p.id)
                const pi = phaseIndex(auto?.phase ?? last?.phase)
                const differs = !!auto && !!last?.phase && last.phase !== auto.phase
                const days = open ? daysUntil(open.date, now) : null
                const rc = riskCount.get(p.id) ?? 0
    const myRisks = showRisks && rc > 0 ? risks.filter(r => r.project_id === p.id && r.status !== '解決') : []
    const rowCls = `cursor-pointer hover:bg-slate-50 ${openId === p.id ? 'bg-sky-50' : ''}`
                return (
                  <Fragment key={p.id}>
                  <tr onClick={() => setOpenId(p.id)} className={`${myRisks.length ? '' : 'border-b border-slate-100'} ${rowCls}`}>
                    <td className={`px-3 py-2.5 ${inGroup ? 'pl-7' : ''}`}>
                      <div className="font-medium text-slate-900">{inGroup ? (periodLabelOf(p) || p.name) : nameOf(p)}</div>
                      <div className="text-[12px] text-slate-400">{inGroup ? '' : normalizeBusiness(p.business)}{p.room_count ? `${inGroup ? '' : '・'}${p.room_count}室` : ''}{p.status !== '進行中' ? `${inGroup && !p.room_count ? '' : '・'}${p.status}` : ''}</div>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">{p.pm_name || <span className="text-slate-300">未設定</span>}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex gap-0.5">
                        {PHASES.map((ph, i) => <span key={ph} title={ph} className={`h-2 flex-1 rounded-sm ${pi < 0 ? 'bg-slate-200' : i < pi ? 'bg-sky-400' : i === pi ? 'bg-sky-600' : 'bg-slate-200'}`} />)}
                      </div>
                      <div className="text-[12px] text-slate-500 mt-1">
                        {pi >= 0 ? PHASES[pi] : '未入力'}
                        {auto && <span className="ml-1 text-[11px] text-sky-700" title={`スケジュール「${auto.scheduleName}」${auto.viaOnly ? '（確定の印はなく、版が1つだけのため）' : '（確定）'}から自動`}>自動</span>}
                        {differs && <span className="ml-1 text-[11px] text-amber-700" title={`最新の更新では「${last!.phase}」と入力されています`}>更新と違う</span>}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      {open ? (
                        <>
                          <div className="text-slate-800 tabular-nums">{open.approx ? '約 ' : ''}{fmtYmdJa(open.date)}</div>
                          <div className={`text-[12px] tabular-nums ${days !== null && days < 0 ? 'text-slate-400' : days !== null && days <= 30 ? 'text-rose-600' : 'text-slate-500'}`}>{days === null ? '' : days < 0 ? `${-days}日経過` : days === 0 ? '本日' : `あと${days}日`}</div>
                        </>
                      ) : <span className="text-slate-300">未設定</span>}
                    </td>
                    <td className="px-3 py-2.5">{last ? <span className={`inline-block px-2 py-0.5 rounded-md border text-[12px] ${HEALTH_CLS[last.health] ?? ''}`}>{last.health}</span> : <span className="text-slate-300">—</span>}</td>
                    <td className="px-3 py-2.5 text-right">{rc > 0 ? <span className="inline-block px-2 py-0.5 rounded-md border text-[12px] bg-rose-50 text-rose-700 border-rose-200">{rc}件</span> : <span className="text-slate-300">0</span>}</td>
                    <td className="px-3 py-2.5 text-slate-700"><div className={`max-w-[420px] whitespace-pre-wrap ${showRisks ? '' : 'line-clamp-2'}`}>{last?.body || <span className="text-slate-300">—</span>}</div></td>
                    <td className="px-3 py-2.5"><span className={`inline-block px-2 py-0.5 rounded-md border text-[12px] ${FRESH_CLS[fresh]}`}>{fresh === 'fresh' ? '更新済 ' : fresh === 'none' || fresh === 'na' ? '' : '未更新 '}{fresh === 'na' && !last ? '—' : ageLabel(last?.created_at ?? null, now)}</span></td>
                  </tr>
                  {myRisks.length > 0 && (
                    <tr onClick={() => setOpenId(p.id)} className={`border-b border-slate-100 ${rowCls}`}>
                      <td colSpan={8} className={`pb-2.5 pr-3 ${inGroup ? 'pl-7' : 'pl-3'}`}>
                        <div className="grid gap-1 border-l-2 border-rose-200 pl-3">
                          {myRisks.map(r => (
                            <div key={r.id} className="flex items-start gap-2 text-[12.5px] leading-snug">
                              <span className={`shrink-0 px-1.5 py-0.5 rounded border text-[11px] ${r.kind === 'リスク' ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-violet-50 text-violet-700 border-violet-200'}`}>{r.kind}</span>
                              <span className="text-slate-800 whitespace-pre-wrap">{r.title}</span>
                              <span className="shrink-0 text-slate-400">{r.status !== '対応中' ? `${r.status}　` : ''}{r.owner ? `担当 ${r.owner}　` : ''}{r.due_date ? `期限 ${r.due_date.slice(5).replace('-', '/')}` : ''}</span>
                            </div>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}
                  </Fragment>
                )
  }

  const chip = (on: boolean) => `px-3 py-1.5 rounded-full border text-[13px] whitespace-nowrap ${on ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'}`

  return (
    <TopShell active="meeting">
      <div className="p-4 lg:p-6 max-w-[1400px]">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 mb-3">
          <h1 className="text-[20px] font-semibold text-slate-900">全体会議</h1>
          <span className="text-[13px] text-slate-500">毎週水曜の全体会議／火曜の定例までに、各案件の更新を入れてください（週の区切り：水曜18時）</span>
        </div>

        {!ready && !loading && (
          <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-[13px] px-3 py-2.5 leading-relaxed">
            更新とリスクを保存するテーブルがまだありません。Supabase の SQL Editor で、<b>supabase-pj-budget-patch-034.sql</b> を実行してください（実行したら、このページを再読み込みします）。
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
          <Tile label="対象の案件" value={`${target.length}件`} />
          <Tile label="今週の更新" value={`${freshN} / ${needUpdate.length}`} tone={freshN === needUpdate.length ? 'ok' : 'warn'} />
          <Tile label="状態が「遅れ」" value={`${lateN}件`} tone={lateN > 0 ? 'bad' : 'ok'} />
          <Tile label="開いているリスク・ペンディング" value={`${openRisks.filter(r => target.some(p => p.id === r.project_id)).length}件`} />
        </div>

        <div className="flex flex-wrap items-center gap-2 mb-3">
          {STATUS_CHIPS.map(s => (
            <button key={s} className={chip(statuses.includes(s))} onClick={() => setStatuses(statuses.includes(s) ? statuses.filter(x => x !== s) : [...statuses, s])}>{s}</button>
          ))}
          <select value={business} onChange={e => setBusiness(e.target.value)} className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-[13px]">
            <option value="all">事業：すべて</option>
            {businesses.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
          <select value={pm} onChange={e => setPm(e.target.value)} className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-[13px]">
            <option value="all">担当：すべて</option>
            {pms.map(b => <option key={b} value={b}>{b}</option>)}
            <option value="__none">担当が未設定</option>
          </select>
          <button className={chip(onlyStale)} onClick={() => setOnlyStale(!onlyStale)}>今週の更新がない案件だけ</button>
          <button className={chip(showRisks)} onClick={() => setShowRisks(!showRisks)} title="画面共有で、リスク・ペンディングを、開かずに読めます">リスクを一覧に表示</button>
          <select value="" onChange={e => { if (e.target.value) setOpenId(e.target.value) }} className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-[13px]" title="一覧に出ていない案件（完了など）に、リスクやコメントを足すときに選びます">
            <option value="">一覧にない案件を開く…</option>
            {projects.filter(p => !inScope(p)).map(p => <option key={p.id} value={p.id}>{nameOf(p)}（{p.status}{p.meeting_mode === 'off' ? '・追わない' : ''}）</option>)}
          </select>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-[13px] min-w-[1040px]">
            <thead>
              <tr className="text-left text-slate-500 bg-slate-50 border-b border-slate-200">
                <th className="px-3 py-2.5 font-medium">案件</th>
                <th className="px-3 py-2.5 font-medium w-24">担当</th>
                <th className="px-3 py-2.5 font-medium w-48">フェーズ</th>
                <th className="px-3 py-2.5 font-medium w-32">OPEN予定</th>
                <th className="px-3 py-2.5 font-medium w-20">状態</th>
                <th className="px-3 py-2.5 font-medium w-16 text-right">リスク</th>
                <th className="px-3 py-2.5 font-medium">ひと言（最新）</th>
                <th className="px-3 py-2.5 font-medium w-28">最終更新</th>
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={8} className="text-center text-slate-400 py-10">読み込み中…</td></tr>}
              {!loading && sections.length === 0 && <tr><td colSpan={8} className="text-center text-slate-400 py-10">該当する案件がありません</td></tr>}
              {sections.map(sec => (
                <Fragment key={sec.name}>
                  <tr className="bg-slate-50 border-y border-slate-200">
                    <td colSpan={8} className="px-3 py-2">
                      <span className="inline-block w-2 h-2 rounded-full mr-2 align-middle" style={{ backgroundColor: BIZ_COLOR[sec.name] ?? '#94A3B8' }} />
                      <span className="text-[14px] font-bold text-slate-900">{sec.name}</span>
                      <span className="ml-3 text-[12.5px] text-slate-500">{sec.rows.length}件　今週の更新 {sec.rows.filter(r => r.fresh === 'fresh').length}/{sec.rows.filter(r => r.fresh !== 'na').length}　開いているリスク {sec.rows.reduce((t, r) => t + (riskCount.get(r.p.id) ?? 0), 0)}件</span>
                    </td>
                  </tr>
                  {sec.units.map(unit => {
                    const grouped = unit.length > 1 && !!unit[0].p.group_id
                    return (
                      <Fragment key={unit[0].p.group_id ?? unit[0].p.id}>
                        {grouped && (
                          <tr className="border-b border-slate-100">
                            <td colSpan={8} className="pl-3 pr-3 pt-2.5 pb-0.5 text-[13px] font-semibold text-slate-900">{unit[0].p.name}<span className="ml-2 text-[12px] font-normal text-slate-400">{unit.length}期</span></td>
                          </tr>
                        )}
                        {unit.map(r => renderRow(r, grouped))}
                      </Fragment>
                    )
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[12px] text-slate-400 mt-2 leading-relaxed">
          行を押すと、更新の入力・リスクの登録ができます。「更新済」は、今週（{md(cycleStart(now).toISOString())} 18時から）に更新があること。フェーズは、確定した概算スケジュールの、今日の週の工程から自動で決まります（スケジュールがない案件は、更新で選んだ値）。OPEN予定は、入居前スケジュールの基準OPEN日、なければ概算スケジュールのOPEN週の初日（約）です。
        </p>
      </div>

      {openProject && (
        <Panel
          key={openProject.id}
          project={openProject}
          updates={updates.filter(u => u.project_id === openProject.id)}
          risks={risks.filter(r => r.project_id === openProject.id)}
          ready={ready}
          autoPhase={autoBy.get(openProject.id)?.phase ?? null}
          onChanged={reload}
          onClose={() => setOpenId(null)}
        />
      )}
    </TopShell>
  )
}

function Tile({ label, value, tone }: { label: string; value: string; tone?: 'ok' | 'warn' | 'bad' }) {
  const cls = tone === 'bad' ? 'text-rose-600' : tone === 'warn' ? 'text-amber-600' : tone === 'ok' ? 'text-emerald-600' : 'text-slate-900'
  return (
    <div className="bg-white rounded-xl border border-slate-200 px-4 py-3">
      <div className="text-[12px] text-slate-500">{label}</div>
      <div className={`text-[22px] font-semibold tabular-nums ${cls}`}>{value}</div>
    </div>
  )
}

// ---- 案件の詳細パネル（更新の入力・リスク／ペンディング・履歴）----
function Panel({ project, updates, risks, ready, autoPhase, onChanged, onClose }: {
  project: Project; updates: StatusUpdate[]; risks: Risk[]; ready: boolean; autoPhase: string | null; onChanged: () => void; onClose: () => void
}) {
  const last = updates[0]
  const [phase, setPhase] = useState(autoPhase ?? last?.phase ?? '')
  const [health, setHealth] = useState(last?.health ?? '順調')
  const [body, setBody] = useState('')
  const [author, setAuthor] = useState(project.pm_name || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showDone, setShowDone] = useState(false)
  const open = openDateOf(project)

  useEffect(() => { try { const a = localStorage.getItem('pjb-meeting-author'); if (a && !project.pm_name) setAuthor(a) } catch { /* 読めなくても動く */ } }, [project.pm_name])

  const setMode = async (v: string) => {
    const { error: e } = await supabase.from('pjb_projects').update({ meeting_mode: v }).eq('id', project.id)
    if (e) { alert(`切り替えられませんでした：${e.message}`); return }
    onChanged()
  }

  const saveUpdate = async () => {
    if (!body.trim() && !last) { setError('ひと言を書いてください'); return }
    setBusy(true)
    setError('')
    try { if (author.trim()) localStorage.setItem('pjb-meeting-author', author.trim()) } catch { /* 保存できなくても動く */ }
    const { error: e } = await supabase.from('pjb_status_updates').insert({ project_id: project.id, phase, health, body: body.trim(), author: author.trim() })
    setBusy(false)
    if (e) { setError(`保存できませんでした：${e.message}`); return }
    setBody('')
    onChanged()
  }

  const openList = risks.filter(r => r.status !== '解決')
  const doneList = risks.filter(r => r.status === '解決')

  return (
    <div data-meeting-panel className="print:hidden fixed top-0 right-0 bottom-0 z-50 w-full sm:w-[480px] bg-white border-l border-slate-200 shadow-2xl overflow-y-auto">
      <div className="sticky top-0 z-10 bg-white border-b border-slate-100 px-4 py-3 flex items-start gap-2">
        <div className="flex-1">
          <div className="text-[16px] font-semibold text-slate-900 leading-tight">{nameOf(project)}</div>
          <div className="text-[12px] text-slate-500 mt-0.5">担当 {project.pm_name || '未設定'}　／　OPEN予定 {open ? `${open.approx ? '約 ' : ''}${fmtYmdJa(open.date)}` : '未設定'}</div>
        </div>
        <button onClick={onClose} className="px-2.5 py-1 rounded-lg border border-slate-200 text-[13px] text-slate-600 hover:bg-slate-50">閉じる（Esc）</button>
      </div>

      <div className="px-4 py-4 space-y-5">
        <section>
          <div className="text-[13px] font-medium text-slate-800 mb-1.5">全体会議で追うか</div>
          {'meeting_mode' in project ? (
            <>
              <div className="flex gap-1.5">
                {MEETING_MODES.map(([v, label]) => (
                  <button key={v} onClick={() => setMode(v)} className={`px-3 py-1.5 rounded-lg border text-[13px] ${(project.meeting_mode ?? '') === v ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-300'}`}>{label}</button>
                ))}
              </div>
              <div className="text-[11.5px] text-slate-400 mt-1">自動：進行中などは出る。完了は、開いているリスクがあるときだけ出る。「追わない」にすると、一覧から消えます（「一覧にない案件を開く」から、いつでも開けます）。</div>
            </>
          ) : <div className="text-[12px] text-amber-700">SQLパッチ036を実行すると、ここで切り替えられます。</div>}
        </section>

        <section>
          <div className="text-[13px] font-medium text-slate-800 mb-2">今週の更新</div>
          <div className="grid grid-cols-2 gap-2 mb-2">
            <label className="text-[12px] text-slate-500">フェーズ{autoPhase ? '（確定スケジュールから自動）' : ''}
              <select value={phase} onChange={e => setPhase(e.target.value)} className="mt-1 w-full px-2 py-2 rounded-lg border border-slate-300 bg-white text-[13px] text-slate-800">
                <option value="">未選択</option>
                {PHASES.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
            <label className="text-[12px] text-slate-500">入力した人
              <input value={author} onChange={e => setAuthor(e.target.value)} placeholder="名前" className="mt-1 w-full px-2 py-2 rounded-lg border border-slate-300 bg-white text-[13px] text-slate-800" />
            </label>
          </div>
          <div className="flex gap-1.5 mb-2">
            {HEALTHS.map(h => (
              <button key={h} onClick={() => setHealth(h)} className={`px-3.5 py-1.5 rounded-lg border text-[13px] ${health === h ? HEALTH_CLS[h] + ' font-semibold' : 'border-slate-300 text-slate-500 bg-white'}`}>{h}</button>
            ))}
          </div>
          <textarea value={body} onChange={e => setBody(e.target.value)} rows={3} placeholder="ひと言（前回から変わったこと・来週やること）"
            className="w-full px-3 py-2 rounded-lg border border-slate-300 text-[13px] leading-relaxed" />
          {error && <div className="mt-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[12.5px] px-3 py-2">{error}</div>}
          <div className="flex justify-end mt-2">
            <button onClick={saveUpdate} disabled={busy || !ready} className="px-4 py-2 text-[13.5px] rounded-lg bg-blue-600 text-white disabled:opacity-40">{busy ? '保存中…' : '更新を保存'}</button>
          </div>
          {last && <div className="text-[11.5px] text-slate-400 mt-1">「変更なし」でも、状態を選んで保存すると、今週の更新になります。</div>}
        </section>

        <section>
          <div className="text-[13px] font-medium text-slate-800 mb-2">リスク・ペンディング（{openList.length}件）</div>
          <div className="space-y-2">
            {openList.length === 0 && <div className="text-[12.5px] text-slate-400">開いているものはありません</div>}
            {openList.map(r => <RiskRow key={r.id} risk={r} onChanged={onChanged} />)}
          </div>
          <AddRisk projectId={project.id} defaultOwner={project.pm_name || ''} ready={ready} onAdded={onChanged} />
          {doneList.length > 0 && (
            <div className="mt-3">
              <button onClick={() => setShowDone(!showDone)} className="text-[12.5px] text-slate-500 underline">{showDone ? '解決済みを隠す' : `解決済みを表示（${doneList.length}件）`}</button>
              {showDone && <div className="space-y-2 mt-2">{doneList.map(r => <RiskRow key={r.id} risk={r} onChanged={onChanged} />)}</div>}
            </div>
          )}
        </section>

        <section>
          <div className="text-[13px] font-medium text-slate-800 mb-2">更新の履歴</div>
          {updates.length === 0 && <div className="text-[12.5px] text-slate-400">まだ更新がありません</div>}
          <div className="space-y-2.5">
            {updates.map(u => (
              <div key={u.id} className="border-l-2 border-slate-200 pl-3">
                <div className="flex items-center gap-2 text-[12px] text-slate-500">
                  <span className="tabular-nums">{new Date(u.created_at).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' })}</span>
                  <span className={`px-1.5 py-0.5 rounded border ${HEALTH_CLS[u.health] ?? ''}`}>{u.health}</span>
                  {u.phase && <span>{u.phase}</span>}
                  {u.author && <span className="text-slate-400">{u.author}</span>}
                </div>
                {u.body && <div className="text-[13px] text-slate-800 whitespace-pre-wrap mt-0.5 leading-relaxed">{u.body}</div>}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  )
}

function RiskRow({ risk: r, onChanged }: { risk: Risk; onChanged: () => void }) {
  const [owner, setOwner] = useState(r.owner)
  const [due, setDue] = useState(r.due_date ?? '')
  const overdue = r.status !== '解決' && r.due_date && r.due_date < new Date().toISOString().slice(0, 10)
  const patch = async (p: Partial<Risk>) => {
    const next = { ...p, ...(p.status ? { resolved_at: p.status === '解決' ? new Date().toISOString() : null } : {}) }
    const { error } = await supabase.from('pjb_risks').update(next).eq('id', r.id)
    if (error) alert(`保存できませんでした：${error.message}`)
    onChanged()
  }
  const remove = async () => {
    if (!window.confirm(`「${r.title}」を削除します。よろしいですか？`)) return
    const { error } = await supabase.from('pjb_risks').delete().eq('id', r.id)
    if (error) alert(`削除できませんでした：${error.message}`)
    onChanged()
  }
  return (
    <div className={`rounded-lg border px-3 py-2 ${r.status === '解決' ? 'border-slate-200 bg-slate-50 text-slate-400' : 'border-slate-200 bg-white'}`}>
      <div className="flex items-start gap-2">
        <span className={`mt-0.5 text-[11px] px-1.5 py-0.5 rounded border ${r.kind === 'リスク' ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-violet-50 text-violet-700 border-violet-200'}`}>{r.kind}</span>
        <div className="flex-1 text-[13px] text-slate-900 leading-snug whitespace-pre-wrap">{r.title}</div>
        <select value={r.status} onChange={e => patch({ status: e.target.value })} className="text-[12px] px-1.5 py-1 rounded border border-slate-300 bg-white text-slate-700">
          {RISK_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-2 mt-1.5 text-[12px] text-slate-500">
        <label className="flex items-center gap-1">担当<input value={owner} onChange={e => setOwner(e.target.value)} onBlur={() => owner !== r.owner && patch({ owner })} className="w-24 px-1.5 py-1 rounded border border-slate-300 text-[12px] text-slate-800" /></label>
        <label className="flex items-center gap-1">期限<input type="date" value={due} onChange={e => setDue(e.target.value)} onBlur={() => due !== (r.due_date ?? '') && patch({ due_date: due || null })} className={`px-1.5 py-1 rounded border text-[12px] ${overdue ? 'border-rose-300 text-rose-700' : 'border-slate-300 text-slate-800'}`} /></label>
        {overdue && <span className="text-rose-600">期限を過ぎています</span>}
        <button onClick={remove} className="ml-auto text-slate-400 hover:text-rose-600">削除</button>
      </div>
    </div>
  )
}

function AddRisk({ projectId, defaultOwner, ready, onAdded }: { projectId: string; defaultOwner: string; ready: boolean; onAdded: () => void }) {
  const [kind, setKind] = useState<string>('リスク')
  const [title, setTitle] = useState('')
  const [owner, setOwner] = useState(defaultOwner)
  const [due, setDue] = useState('')
  const [busy, setBusy] = useState(false)
  const add = async () => {
    if (!title.trim()) return
    setBusy(true)
    const { error } = await supabase.from('pjb_risks').insert({ project_id: projectId, kind, title: title.trim(), owner: owner.trim(), due_date: due || null })
    setBusy(false)
    if (error) { alert(`追加できませんでした：${error.message}`); return }
    setTitle(''); setDue('')
    onAdded()
  }
  return (
    <div className="mt-3 rounded-lg border border-dashed border-slate-300 px-3 py-2.5">
      <div className="flex gap-1.5 mb-2">
        {RISK_KINDS.map(k => <button key={k} onClick={() => setKind(k)} className={`px-3 py-1 rounded-lg border text-[12.5px] ${kind === k ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-300'}`}>{k}</button>)}
      </div>
      <textarea value={title} onChange={e => setTitle(e.target.value)} rows={2} placeholder="内容（例：外壁の色の是正。12月中に施工）" className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-[13px]" />
      <div className="flex flex-wrap items-center gap-2 mt-2 text-[12px] text-slate-500">
        <label className="flex items-center gap-1">担当<input value={owner} onChange={e => setOwner(e.target.value)} className="w-24 px-1.5 py-1 rounded border border-slate-300 text-[12px] text-slate-800" /></label>
        <label className="flex items-center gap-1">期限<input type="date" value={due} onChange={e => setDue(e.target.value)} className="px-1.5 py-1 rounded border border-slate-300 text-[12px] text-slate-800" /></label>
        <button onClick={add} disabled={busy || !ready || !title.trim()} className="ml-auto px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-[13px] disabled:opacity-40">{busy ? '追加中…' : '追加する'}</button>
      </div>
    </div>
  )
}
