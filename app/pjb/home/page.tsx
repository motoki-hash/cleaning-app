'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import TopShell from '../components/TopShell'
import { useMeetingData, freshnessOf, lastActivityAt, ageLabel, isClosedStatus, riskIsMajor, riskNeedsDecision } from '@/lib/pjb/meeting'
import { useProjectCards } from '@/lib/pjb/useProjectCards'
import { useScheduleOverview } from '@/lib/pjb/useScheduleOverview'
import { useAllOrders } from '@/lib/pjb/useAllOrders'
import { alertsForAll } from '@/lib/pjb/controlAlerts'
import { primaryAlerts, unknownAlerts, type AlertKey } from '@/lib/pjb/alerts'
import { completenessRowsOf } from '@/lib/pjb/completeness'
import { useInvoiceCounts } from '@/lib/pjb/useInvoiceCounts'
import { normalizeBusiness } from '@/lib/pjb/constants'
import { nameOf, todayYmd } from '../meeting/shared'

// ホーム：今日、見るべき案件。異常のある案件だけを上に出す（正常な案件は出さない）。
// 判定は全体会議と同じ関数。判定できないものは「判定不可」であり、正常ではない。
const LIMIT = 10
// 「入力が足りない」ことを知らせる検知は、異常ではなく入力不足なので、要対応には入れない（入力状況で扱う）
const DATA_GAP: AlertKey[] = ['openUnset', 'noSchedule', 'noFinal', 'noPm']

export default function HomePage() {
  const { projects, updates, risks, decisions, autoBy, schedBy, loading } = useMeetingData()
  const { cards } = useProjectCards(true)
  const ov = useScheduleOverview(true)
  const ordersBy = useAllOrders(true)
  const [business, setBusiness] = useState('all')
  const [showAll, setShowAll] = useState(false)
  const today = todayYmd()

  const alertMap = useMemo(() => alertsForAll({ projects, updates, risks, decisions, autoBy, cards, ov, ordersBy }), [projects, updates, risks, decisions, autoBy, cards, ov, ordersBy])
  const invoiceCount = useInvoiceCounts()
  const compRows = useMemo(() => completenessRowsOf({ projects, cards, risks, autoBy, schedBy, updates, invoiceCount }), [projects, cards, risks, autoBy, schedBy, updates, invoiceCount])

  const scoped = useMemo(() => projects.filter(p => p.status === '進行中' && p.meeting_mode !== 'off' && (business === 'all' || normalizeBusiness(p.business) === business)), [projects, business])
  const ids = useMemo(() => new Set(scoped.map(p => p.id)), [scoped])
  const businesses = useMemo(() => Array.from(new Set(projects.filter(p => p.status === '進行中').map(p => normalizeBusiness(p.business)))), [projects])
  const openRisks = useMemo(() => risks.filter(r => !isClosedStatus(r.status) && ids.has(r.project_id)), [risks, ids])

  const stat = useMemo(() => {
    const has = (k: AlertKey) => scoped.filter(p => primaryAlerts(alertMap.get(p.id) ?? []).some(a => a.key === k) || (alertMap.get(p.id) ?? []).some(a => a.key === k && a.state === 'alert')).length
    return {
      delay: has('openDelay'), budget: has('budgetOver'), margin: has('marginLow'),
      major: openRisks.filter(riskIsMajor).length,
      overdue: scoped.filter(p => (alertMap.get(p.id) ?? []).some(a => (a.key === 'riskOverdue' || a.key === 'decisionOverdue') && a.state === 'alert')).length,
      decision: openRisks.filter(riskNeedsDecision).length,
      unknown: scoped.reduce((t, p) => t + unknownAlerts(alertMap.get(p.id) ?? []).length, 0),
      missing: compRows.filter(r => ids.has(r.p.id) && r.c.missing.length > 0).length,
    }
  }, [scoped, alertMap, openRisks, compRows, ids])

  // 今日の要対応：検知の重さ（赤3・黄1）と、重大リスク（1件3）の合計が大きい順。異常のない案件は出さない
  const todo = useMemo(() => {
    const majorBy = new Map<string, number>()
    for (const r of openRisks.filter(riskIsMajor)) majorBy.set(r.project_id, (majorBy.get(r.project_id) ?? 0) + 1)
    return scoped.map(p => {
      const al = primaryAlerts(alertMap.get(p.id) ?? []).filter(a => !DATA_GAP.includes(a.key))
      const major = majorBy.get(p.id) ?? 0
      return { p, al, major, score: al.reduce((t, a) => t + (a.level === 'high' ? 3 : 1), 0) + major * 3 }
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score || nameOf(a.p).localeCompare(nameOf(b.p), 'ja'))
  }, [scoped, alertMap, openRisks])

  const lastBy = useMemo(() => {
    const m = new Map<string, string>()
    for (const u of updates) if (!m.has(u.project_id)) m.set(u.project_id, u.created_at)
    // リスク・ペンディングの更新（ネクストの入力など）も、更新として数える
    const rs = new Map<string, typeof openRisks>()
    for (const r of openRisks) rs.set(r.project_id, [...(rs.get(r.project_id) ?? []), r])
    for (const p of scoped) { const at = lastActivityAt(m.get(p.id) ?? null, rs.get(p.id) ?? []); if (at) m.set(p.id, at) }
    return m
  }, [updates, openRisks, scoped])
  const noUpdate = useMemo(() => scoped.filter(p => freshnessOf(lastBy.get(p.id) ?? null) !== 'fresh').map(p => ({ p, at: lastBy.get(p.id) ?? null }))
    .sort((a, b) => (a.at ?? '').localeCompare(b.at ?? '')), [scoped, lastBy])

  const byStaff = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of compRows.filter(x => ids.has(x.p.id) && x.c.missing.length > 0)) for (const n of (r.pms.length ? r.pms : ['担当が未設定'])) m.set(n, (m.get(n) ?? 0) + r.c.missing.length)
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1])
  }, [compRows, ids])

  const openDecisions = useMemo(() => decisions.filter(d => !d.done && (!d.project_id || ids.has(d.project_id)))
    .sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999')), [decisions, ids])
  const projectById = useMemo(() => new Map(projects.map(p => [p.id, p])), [projects])

  const tile = (label: string, n: number, href: string, tone: 'bad' | 'warn' | 'plain') => (
    <Link key={label} href={href} className="rounded-xl border border-slate-200 bg-white px-4 py-3 hover:bg-slate-50">
      <div className="text-[12px] text-slate-500">{label}</div>
      <div className={`text-[22px] font-semibold tabular-nums leading-tight ${n > 0 && tone === 'bad' ? 'text-rose-600' : n > 0 && tone === 'warn' ? 'text-amber-600' : 'text-slate-900'}`}>{n}</div>
    </Link>
  )
  const box = 'rounded-xl border border-slate-200 bg-white'
  const shown = showAll ? todo : todo.slice(0, LIMIT)

  return (
    <TopShell active="home2">
      <div className="p-4 lg:p-6 max-w-[1500px]">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 mb-3">
          <h1 className="text-[20px] font-semibold text-slate-900">ホーム</h1>
          <span className="text-[13px] text-slate-500">進行中の案件のうち、いま見るべきものだけを出しています。判定できない項目は「判定不可」で、正常ではありません。</span>
          <select value={business} onChange={e => setBusiness(e.target.value)} className={`ml-auto px-3 py-1.5 rounded-lg border text-[13px] ${business !== 'all' ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-300 bg-white'}`}>
            <option value="all">事業：すべて</option>
            {businesses.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
        </div>

        {loading || ov.loading ? <p className="text-[13px] text-slate-400 py-8">読み込み中…</p> : (<>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 mb-5">
            {tile('開業遅延', stat.delay, '/pjb/meeting?view=schedule', 'bad')}
            {tile('予算超過', stat.budget, '/pjb/meeting', 'bad')}
            {tile('利益率未達', stat.margin, '/pjb/meeting', 'warn')}
            {tile('重大リスク', stat.major, '/pjb/meeting?view=risk', 'bad')}
            {tile('期限超過（リスク・決定）', stat.overdue, '/pjb/meeting?view=risk', 'bad')}
            {tile('判断待ち', stat.decision, '/pjb/meeting?view=meeting', 'warn')}
            {tile('入力不足の案件', stat.missing, '/pjb/completeness', 'warn')}
            {tile('判定不可の項目', stat.unknown, '/pjb/completeness', 'plain')}
          </div>

          <section className={`${box} mb-5`}>
            <div className="flex items-baseline gap-3 px-4 pt-3 pb-2">
              <h2 className="text-[15px] font-semibold text-slate-900">今日の要対応</h2>
              <span className="text-[13px] tabular-nums text-slate-700">{todo.length}件</span>
              <span className="text-[12px] text-slate-400">検知の重さと重大リスクの多い順（進行中 {scoped.length}件のうち、異常があるもの。入力不足は「入力状況」で）</span>
            </div>
            {todo.length === 0 ? <div className="px-4 pb-4 text-[13px] text-slate-400">検知された異常はありません。判定できない項目は、入力状況で確認できます。</div> : (
              <div className="divide-y divide-slate-100 border-t border-slate-100">
                {shown.map(({ p, al, major }) => (
                  <div key={p.id} className={`flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 border-l-4 ${al.some(a => a.level === 'high') || major > 0 ? 'border-l-rose-500' : 'border-l-amber-400'}`}>
                    <Link href={`/pjb/${p.id}`} className="w-60 shrink-0 truncate text-[13.5px] font-medium text-slate-900 hover:text-blue-600 hover:underline">{nameOf(p)}</Link>
                    <span className="w-20 shrink-0 truncate text-[12.5px] text-slate-500">{p.pm_name || '担当未設定'}</span>
                    <div className="flex-1 min-w-[260px] flex flex-wrap gap-1.5">
                      {major > 0 && <span className="px-1.5 py-0.5 rounded border text-[11.5px] bg-rose-50 text-rose-700 border-rose-200">重大リスク {major}</span>}
                      {al.slice(0, 4).map(a => <span key={a.key} title={a.detail} className={`px-1.5 py-0.5 rounded border text-[11.5px] ${a.level === 'high' ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-amber-50 text-amber-800 border-amber-200'}`}>{a.label}</span>)}
                      {al.length > 4 && <span className="text-[11.5px] text-slate-400">ほか{al.length - 4}</span>}
                    </div>
                    <div className="flex gap-3 text-[12.5px]">
                      <Link href={`/pjb/${p.id}`} className="text-blue-600 hover:underline">案件</Link>
                      <Link href={`/pjb/${p.id}/risks`} className="text-blue-600 hover:underline">リスク・決定</Link>
                      <Link href={`/pjb/${p.id}/schedule`} className="text-blue-600 hover:underline">スケジュール</Link>
                    </div>
                  </div>
                ))}
                {todo.length > LIMIT && <button onClick={() => setShowAll(v => !v)} className="w-full py-2 text-[12.5px] text-slate-500 hover:bg-slate-50">{showAll ? `先頭の${LIMIT}件だけにする` : `ほか ${todo.length - LIMIT}件を表示`}</button>}
              </div>
            )}
          </section>

          <div className="grid gap-4 lg:grid-cols-3">
            <section className={box}>
              <div className="px-4 pt-3 pb-2 flex items-baseline gap-2"><h2 className="text-[14px] font-semibold text-slate-900">今週の更新がない案件</h2><span className="text-[13px] tabular-nums text-slate-700">{noUpdate.length}件</span></div>
              <div className="divide-y divide-slate-100 border-t border-slate-100">
                {noUpdate.slice(0, 8).map(({ p, at }) => (
                  <div key={p.id} className="flex items-center gap-2 px-4 py-1.5 text-[13px]">
                    <Link href={`/pjb/${p.id}`} className="flex-1 truncate hover:text-blue-600 hover:underline">{nameOf(p)}</Link>
                    <span className={`shrink-0 text-[12px] ${at ? 'text-slate-500' : 'text-rose-600'}`}>{ageLabel(at)}</span>
                  </div>
                ))}
                {noUpdate.length === 0 && <div className="px-4 py-3 text-[13px] text-slate-400">すべて今週は更新済みです</div>}
                {noUpdate.length > 8 && <Link href="/pjb/meeting" className="block px-4 py-1.5 text-[12.5px] text-slate-500 hover:bg-slate-50">ほか {noUpdate.length - 8}件（全体会議で更新）</Link>}
              </div>
            </section>

            <section className={box}>
              <div className="px-4 pt-3 pb-2 flex items-baseline gap-2"><h2 className="text-[14px] font-semibold text-slate-900">担当者別の入力不足</h2><span className="text-[12px] text-slate-400">不足の項目数</span></div>
              <div className="divide-y divide-slate-100 border-t border-slate-100">
                {byStaff.slice(0, 8).map(([n, k]) => (
                  <Link key={n} href="/pjb/completeness" className="flex items-center gap-2 px-4 py-1.5 text-[13px] hover:bg-slate-50">
                    <span className={`flex-1 truncate ${n === '担当が未設定' ? 'text-slate-400' : ''}`}>{n}</span><span className="shrink-0 tabular-nums text-amber-700">{k}</span>
                  </Link>
                ))}
                {byStaff.length === 0 && <div className="px-4 py-3 text-[13px] text-slate-400">入力不足はありません</div>}
              </div>
            </section>

            <section className={box}>
              <div className="px-4 pt-3 pb-2 flex items-baseline gap-2"><h2 className="text-[14px] font-semibold text-slate-900">会議の決定事項（未完了）</h2><span className="text-[13px] tabular-nums text-slate-700">{openDecisions.length}件</span></div>
              <div className="divide-y divide-slate-100 border-t border-slate-100">
                {openDecisions.slice(0, 6).map(d => {
                  const p = d.project_id ? projectById.get(d.project_id) : null
                  const over = !!d.due_date && d.due_date < today
                  return (
                    <div key={d.id} className="px-4 py-1.5 text-[13px]">
                      <div className="truncate" title={d.decision}>{d.decision}</div>
                      <div className="text-[12px] text-slate-400 flex gap-3"><span className="truncate">{p ? nameOf(p) : '全体'}</span>{d.due_date && <span className={over ? 'text-rose-600 font-medium' : ''}>期限 {d.due_date.slice(5).replace('-', '/')}{over ? '（超過）' : ''}</span>}</div>
                    </div>
                  )
                })}
                {openDecisions.length === 0 && <div className="px-4 py-3 text-[13px] text-slate-400">未完了の決定事項はありません</div>}
              </div>
            </section>
          </div>
        </>)}
      </div>
    </TopShell>
  )
}
