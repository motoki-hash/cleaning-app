'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import TopShell from '../components/TopShell'
import { useMeetingData, isClosedStatus, openDateOf, phaseIndex } from '@/lib/pjb/meeting'
import { useProjectCards } from '@/lib/pjb/useProjectCards'
import { completenessOf, ITEM_LABEL, type ItemKey, type Completeness } from '@/lib/pjb/completeness'
import { normalizeBusiness } from '@/lib/pjb/constants'
import { nameOf } from '../meeting/shared'
import type { Project } from '@/lib/pjb/types'

// 入力状況：案件ごとの「管理に必要な情報の入り具合」。不足は「判定不可」であって、正常ではない。
// ここでは入力はしない（不足の項目から、入力する画面へ移動する）。

type Row = { p: Project; pms: string[]; c: Completeness; phase: string | null }

export default function CompletenessPage() {
  const { projects, risks, autoBy, schedBy, updates, loading } = useMeetingData()
  const { cards } = useProjectCards(true)
  const [mode, setMode] = useState<'project' | 'staff'>('project')
  const [business, setBusiness] = useState('all')
  const [onlyMissing, setOnlyMissing] = useState(true)
  const [item, setItem] = useState<ItemKey | ''>('')

  const rows: Row[] = useMemo(() => {
    const cardBy = new Map(cards.map(c => [c.project.id, c]))
    const lastPhase = new Map<string, string>()
    for (const u of updates) if (!lastPhase.has(u.project_id) && u.phase) lastPhase.set(u.project_id, u.phase)
    const openBy = new Map<string, typeof risks>()
    for (const r of risks) if (!isClosedStatus(r.status)) openBy.set(r.project_id, [...(openBy.get(r.project_id) ?? []), r])
    return projects
      .filter(p => p.status === '進行中' && p.meeting_mode !== 'off')
      .map(p => {
        const card = cardBy.get(p.id)
        const auto = autoBy.get(p.id)
        const sch = schedBy.get(p.id)
        const phase = auto?.phase ?? lastPhase.get(p.id) ?? null
        const pms = card?.pmNames ?? (p.pm_name ? [p.pm_name] : [])
        const c = completenessOf({
          project: p, pmNames: pms, qaNames: card?.qaNames ?? [], designNames: card?.designNames ?? [],
          totalBudget: card?.totalBudget ?? p.total_budget ?? 0,
          openKnown: !!openDateOf(p, auto?.openWeek),
          phase, roughCount: sch?.count ?? 0, hasFinal: sch?.hasFinal ?? false, openRisks: openBy.get(p.id) ?? [],
        })
        return { p, pms, c, phase }
      })
  }, [projects, cards, risks, autoBy, schedBy, updates])

  const scoped = rows.filter(r => business === 'all' || normalizeBusiness(r.p.business) === business)
  const businesses = Array.from(new Set(rows.map(r => normalizeBusiness(r.p.business))))
  const itemCounts = useMemo(() => {
    const m = new Map<ItemKey, number>()
    for (const r of scoped) for (const x of r.c.missing) m.set(x.key, (m.get(x.key) ?? 0) + 1)
    return m
  }, [scoped])
  const shown = scoped
    .filter(r => (!onlyMissing || r.c.missing.length > 0) && (!item || r.c.missing.some(x => x.key === item)))
    .sort((a, b) => (a.c.rate ?? 2) - (b.c.rate ?? 2) || nameOf(a.p).localeCompare(nameOf(b.p), 'ja'))
  const withMissing = scoped.filter(r => r.c.missing.length > 0).length
  const avg = (() => {
    const list = scoped.filter(r => r.c.rate !== null)
    return list.length ? list.reduce((t, r) => t + (r.c.rate as number), 0) / list.length : null
  })()

  // 担当者別：進行管理の担当ごとに、担当案件と不足の数
  const staff = useMemo(() => {
    const m = new Map<string, Row[]>()
    for (const r of shown) for (const n of (r.pms.length ? r.pms : ['担当が未設定'])) m.set(n, [...(m.get(n) ?? []), r])
    return Array.from(m.entries())
      .map(([name, list]) => ({ name, list, miss: list.reduce((t, r) => t + r.c.missing.length, 0) }))
      .sort((a, b) => (a.name === '担当が未設定' ? -1 : b.name === '担当が未設定' ? 1 : b.miss - a.miss))
  }, [shown])

  const chip = (on: boolean) => `px-3 py-1.5 rounded-full border text-[13px] whitespace-nowrap ${on ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'}`
  const bar = (rate: number | null) => rate === null ? <span className="text-[12px] text-slate-400">判定不可</span> : (
    <div className="flex items-center gap-2">
      <div className="w-20 h-2 rounded-full bg-slate-100 overflow-hidden"><div className={`h-full ${rate < 0.5 ? 'bg-rose-500' : rate < 1 ? 'bg-amber-400' : 'bg-slate-400'}`} style={{ width: `${Math.round(rate * 100)}%` }} /></div>
      <span className="text-[12.5px] tabular-nums text-slate-700 w-9">{Math.round(rate * 100)}%</span>
    </div>
  )
  const missChips = (r: Row) => (
    <div className="flex flex-wrap gap-1.5">
      {r.c.missing.map(x => (
        <Link key={x.key} href={x.href} title={`${x.hint}（押すと、入力する画面へ）`} className="px-2 py-0.5 rounded border border-amber-300 bg-amber-50 text-amber-800 text-[12px] hover:bg-amber-100">{x.label}</Link>
      ))}
    </div>
  )

  return (
    <TopShell active="completeness">
      <div className="p-4 lg:p-6 max-w-[1500px]">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 mb-3">
          <h1 className="text-[20px] font-semibold text-slate-900">入力状況</h1>
          <span className="text-[13px] text-slate-500">進行中の案件について、管理に必要な情報の入り具合です。不足は「判定不可」であり、正常ではありません。不足の項目を押すと、入力する画面へ移動します。</span>
        </div>

        <div className="flex flex-wrap items-center gap-2 mb-3">
          <div className="flex gap-1">
            <button onClick={() => setMode('project')} className={chip(mode === 'project')}>案件別</button>
            <button onClick={() => setMode('staff')} className={chip(mode === 'staff')}>担当者別</button>
          </div>
          <select value={business} onChange={e => setBusiness(e.target.value)} className={`px-3 py-1.5 rounded-lg border text-[13px] ${business !== 'all' ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-300 bg-white'}`}>
            <option value="all">事業：すべて</option>
            {businesses.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
          <label className="flex items-center gap-1.5 text-[13px] text-slate-700"><input type="checkbox" checked={onlyMissing} onChange={e => setOnlyMissing(e.target.checked)} />不足のある案件だけ</label>
          <span className="ml-auto text-[13px] text-slate-500">進行中 {scoped.length}件　不足のある案件 {withMissing}件　平均の充足率 {avg === null ? '判定不可' : `${Math.round(avg * 100)}%`}</span>
        </div>

        <div className="flex flex-wrap gap-1.5 mb-3">
          <button onClick={() => setItem('')} className={chip(item === '')}>すべての不足</button>
          {Array.from(itemCounts.entries()).sort((a, b) => b[1] - a[1]).map(([k, n]) => (
            <button key={k} onClick={() => setItem(item === k ? '' : k)} className={chip(item === k)}>{ITEM_LABEL[k]}<span className={`ml-1.5 tabular-nums ${item === k ? 'text-white' : 'text-rose-600'}`}>{n}</span></button>
          ))}
        </div>

        {loading ? <p className="text-[13px] text-slate-400 py-8">読み込み中…</p> : shown.length === 0 ? (
          <p className="text-[13px] text-slate-400 py-8">該当する案件はありません。</p>
        ) : mode === 'project' ? (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-[13px]">
              <thead className="bg-slate-50 text-slate-500 text-[12px]">
                <tr><th className="text-left px-3 py-2 font-medium">案件・期</th><th className="text-left px-3 py-2 font-medium">フェーズ</th><th className="text-left px-3 py-2 font-medium">充足率</th><th className="text-left px-3 py-2 font-medium">不足（押すと入力画面へ）</th><th className="text-left px-3 py-2 font-medium">担当</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map(r => (
                  <tr key={r.p.id} className="align-top">
                    <td className="px-3 py-2.5"><Link href={`/pjb/${r.p.id}`} className="font-medium text-slate-900 hover:text-blue-600 hover:underline">{nameOf(r.p)}</Link></td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{phaseIndex(r.phase) >= 0 ? r.phase : <span className="text-slate-400">判定不可</span>}</td>
                    <td className="px-3 py-2.5">{bar(r.c.rate)}</td>
                    <td className="px-3 py-2.5">{r.c.missing.length ? missChips(r) : <span className="text-slate-400 text-[12px]">不足なし</span>}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">{r.pms.length ? r.pms.join('・') : <span className="text-slate-400">未設定</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="space-y-3">
            {staff.map(s => (
              <div key={s.name} className="rounded-xl border border-slate-200 bg-white">
                <div className="flex items-baseline gap-3 px-4 py-2.5 border-b border-slate-100">
                  <span className={`text-[14px] font-semibold ${s.name === '担当が未設定' ? 'text-slate-400' : 'text-slate-900'}`}>{s.name}</span>
                  <span className="text-[12.5px] text-slate-500">担当 {s.list.length}件　不足 {s.miss}項目</span>
                </div>
                <div className="divide-y divide-slate-100">
                  {s.list.map(r => (
                    <div key={r.p.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 px-4 py-2">
                      <Link href={`/pjb/${r.p.id}`} className="w-56 shrink-0 text-[13px] text-slate-900 hover:text-blue-600 hover:underline">{nameOf(r.p)}</Link>
                      <div className="w-32 shrink-0">{bar(r.c.rate)}</div>
                      <div className="flex-1 min-w-[200px]">{missChips(r)}</div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="text-[12px] text-slate-400 mt-4 leading-relaxed">
          必要な項目はフェーズで変わります。企画・設計：進行管理の担当・OPEN見込み・PJ総予算。見積・契約から：概算スケジュール・売上計上月（版が複数なら確定版の印）。工事から：品質管理・デザインの担当。リスクに未評価があれば、重要度。
          フェーズが判定できない案件は、見積・契約の段階として数えます。
        </p>
      </div>
    </TopShell>
  )
}
