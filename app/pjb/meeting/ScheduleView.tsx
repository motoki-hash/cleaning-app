'use client'

import { Fragment, useMemo, useState } from 'react'
import { addDays, diffDays, parseYmd } from '@/lib/pjb/schedule'
import { fmtYmdJa } from '@/lib/pjb/meeting'
import type { ScheduleOverview } from '@/lib/pjb/useScheduleOverview'
import { ganttRowOf, isScheduleDelayed, type GanttRow, type Span } from '@/lib/pjb/ganttSummary'
import { nameOf, deliveryText, type Row } from './shared'

// 工程管理：既存のスケジュールを案件ごとに1行へ集計して並べる。ここでは工程を作らない・直さない（行から、その案件のスケジュールへ）。
// 当初＝基準計画（保存したもの）／最新＝確定版／実績＝実績日。判断できないものは、日付を作らず「判定不可」と出す。
type Item = { r: Row; g: GanttRow; openDiff: number | null }
const SCALES = [['4', '詳細'], ['2', '標準'], ['1', '全体']] as const
const LABEL_W = 250

export default function ScheduleView({ rows, ov }: { rows: Row[]; ov: ScheduleOverview }) {
  const [scale, setScale] = useState<'4' | '2' | '1'>('2')
  const [onlyDelay, setOnlyDelay] = useState(false)
  const [hideGaps, setHideGaps] = useState(false)
  const [sortBy, setSortBy] = useState<'delay' | 'open'>('delay')
  const [openIds, setOpenIds] = useState<Set<string>>(new Set())
  const px = Number(scale)
  const now = new Date(); const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())

  const items: Item[] = useMemo(() => rows.filter(r => r.p.status !== '完了').map(r => {
    const g = ganttRowOf(r.p, ov.scheds.get(r.p.id) ?? [], ov.tasks.get(r.p.id) ?? [], ov.bars.get(r.p.id) ?? [], ov.baselines.get(r.p.id) ?? null, ov.actuals, ov.milestones.get(r.p.id) ?? [])
    return { r, g, openDiff: r.diff }
  }), [rows, ov.scheds, ov.tasks, ov.bars, ov.baselines, ov.actuals, ov.milestones])

  const openTime = (r: Row) => r.open?.date.getTime() ?? (r.delivery ? parseYmd(r.delivery).getTime() : Infinity)
  const delayOf = (i: Item) => Math.max(i.openDiff ?? -9999, i.g.endDiff ?? -9999)
  const shown = useMemo(() => {
    let list = items
    if (onlyDelay) list = list.filter(i => (i.openDiff ?? 0) > 0 || isScheduleDelayed(i.g))
    if (hideGaps) list = list.filter(i => !i.g.latest)
    return [...list].sort((a, b) => sortBy === 'delay'
      ? delayOf(b) - delayOf(a) || nameOf(a.r.p).localeCompare(nameOf(b.r.p), 'ja')
      : openTime(a.r) - openTime(b.r))
  }, [items, onlyDelay, hideGaps, sortBy])

  // 横軸：表示する案件の、最初〜最後の日付（月の初めと終わりに丸める）
  const range = useMemo(() => {
    const ds: Date[] = [today]
    const push = (s: Span | null) => { if (s) ds.push(s.start, s.end) }
    for (const i of shown) {
      push(i.g.latest); push(i.g.base); push(i.g.actual)
      if (i.r.open) ds.push(i.r.open.date)
      if (i.r.baseline) ds.push(i.r.baseline)
      if (i.r.p.actual_open_date) ds.push(parseYmd(i.r.p.actual_open_date))
      for (const m of i.g.milestones) for (const x of [m.planned_date, m.baseline_date, m.actual_date]) if (x) ds.push(parseYmd(x))
    }
    const min = new Date(Math.min(...ds.map(d => d.getTime()))), max = new Date(Math.max(...ds.map(d => d.getTime())))
    const start = new Date(min.getFullYear(), min.getMonth(), 1), end = new Date(max.getFullYear(), max.getMonth() + 1, 0)
    const months: Array<{ d: Date; label: string }> = []
    for (let d = new Date(start); d <= end; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) months.push({ d, label: d.getMonth() === 0 || months.length === 0 ? `${d.getFullYear()}/${d.getMonth() + 1}` : `${d.getMonth() + 1}` })
    return { start, end, months, width: (diffDays(start, end) + 1) * px }
  }, [shown, px]) // eslint-disable-line react-hooks/exhaustive-deps
  const x = (d: Date) => diffDays(range.start, d) * px
  const bar = (s: Span, cls: string, top: number, h = 6, key?: string) => (
    <div key={key} className={`absolute rounded-sm ${cls}`} style={{ left: x(s.start), width: Math.max((diffDays(s.start, s.end) + 1) * px, 3), top, height: h }} />
  )
  const diamond = (d: Date, cls: string, title: string, key?: string) => (
    <div key={key} title={title} className={`absolute w-2.5 h-2.5 rotate-45 ${cls}`} style={{ left: x(d) - 5, top: 3 }} />
  )

  const n = (f: (i: Item) => boolean) => items.filter(f).length
  const stats = {
    delay: n(i => (i.openDiff ?? 0) > 0 || isScheduleDelayed(i.g)),
    noBase: n(i => !!i.g.latest && !i.g.base),
    noActual: n(i => !!i.g.latest && !i.g.actual),
    noSched: n(i => !i.g.latest),
  }
  const toggle = (id: string) => setOpenIds(prev => { const s = new Set(prev); if (s.has(id)) s.delete(id); else s.add(id); return s })
  const chip = (on: boolean) => `px-3 py-1.5 rounded-full border text-[13px] whitespace-nowrap ${on ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'}`

  return (
    <div>
      {(ov.need040 || ov.need041) && (
        <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-[13px] px-3 py-2.5 leading-relaxed">
          {ov.need040 && <>基準計画と実績を使うには、<b>supabase-pj-budget-patch-040.sql</b> を実行してください。</>}
          {ov.need040 && ov.need041 && '　'}
          {ov.need041 && <>マイルストーンを使うには、<b>supabase-pj-budget-patch-041.sql</b> を実行してください。</>}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <button onClick={() => setOnlyDelay(v => !v)} className={chip(onlyDelay)}>遅れのある案件だけ<span className={`ml-1.5 tabular-nums ${onlyDelay ? 'text-white' : 'text-rose-600'}`}>{stats.delay}</span></button>
        <button onClick={() => setHideGaps(v => !v)} className={chip(hideGaps)}>データ不足の案件を隠す<span className="ml-1.5 tabular-nums text-slate-400">{stats.noSched}</span></button>
        <select value={sortBy} onChange={e => setSortBy(e.target.value as 'delay' | 'open')} className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-[13px]">
          <option value="delay">遅れが大きい順</option><option value="open">OPEN・納品が近い順</option>
        </select>
        <div className="flex gap-1 ml-auto">{SCALES.map(([v, l]) => <button key={v} onClick={() => setScale(v)} className={chip(scale === v)}>{l}</button>)}</div>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 mb-2 text-[12.5px] text-slate-500">
        <span>表示 {shown.length}件／対象 {items.length}件</span>
        <span>基準計画なし（当初が不明）{stats.noBase}件</span>
        <span>実績の入力なし {stats.noActual}件</span>
        <span>確定版・スケジュールなし {stats.noSched}件</span>
        <span title="発注の納品予定日・請求期限がほとんど未入力のため">発注・納品の遅れ：判定不可（日付が未入力）</span>
      </div>
      <div className="flex flex-wrap items-center gap-4 mb-2 text-[12px] text-slate-500">
        <span className="flex items-center gap-1.5"><span className="inline-block w-6 h-1.5 rounded-sm bg-slate-300" />当初（基準計画）</span>
        <span className="flex items-center gap-1.5"><span className="inline-block w-6 h-1.5 rounded-sm bg-sky-600" />最新（確定版）</span>
        <span className="flex items-center gap-1.5"><span className="inline-block w-6 h-1.5 rounded-sm bg-rose-500" />当初より後ろにずれた部分</span>
        <span className="flex items-center gap-1.5"><span className="inline-block w-6 h-1.5 rounded-sm bg-slate-800" />実績</span>
        <span className="flex items-center gap-1.5"><span className="inline-block w-2.5 h-2.5 rotate-45 border border-slate-400 bg-white" />当初OPEN</span>
        <span className="flex items-center gap-1.5"><span className="inline-block w-2.5 h-2.5 rotate-45 bg-sky-600" />最新OPEN</span>
        <span className="flex items-center gap-1.5"><span className="inline-block w-2.5 h-2.5 rotate-45 bg-slate-800" />実際のOPEN</span>
        <span className="flex items-center gap-1.5"><span className="inline-block w-2 h-2 rotate-45 bg-amber-500" />マイルストーン（予定）</span>
        <span className="flex items-center gap-1.5"><span className="inline-block w-px h-3 bg-rose-400" />今日</span>
      </div>

      {ov.loading ? <p className="text-[13px] text-slate-400 py-8">読み込み中…</p> : shown.length === 0 ? (
        <p className="text-[13px] text-slate-400 py-8">該当する案件はありません。</p>
      ) : (
        <div className="overflow-auto rounded-xl border border-slate-200 bg-white max-h-[calc(100vh-280px)]">
          <div style={{ width: LABEL_W + range.width, minWidth: '100%' }}>
            <div className="sticky top-0 z-20 flex bg-slate-50 border-b border-slate-200 text-[12px] text-slate-500">
              <div className="sticky left-0 z-30 bg-slate-50 px-3 py-2 border-r border-slate-200 shrink-0" style={{ width: LABEL_W }}>案件・期　／　遅れ</div>
              <div className="relative h-8 shrink-0" style={{ width: range.width }}>
                {range.months.map(m => <div key={m.d.getTime()} className="absolute top-0 bottom-0 border-l border-slate-200 pl-1 pt-2" style={{ left: x(m.d) }}>{m.label}</div>)}
              </div>
            </div>
            {shown.map(({ r, g, openDiff }) => {
              const open = openIds.has(r.p.id)
              const gapText = g.gaps.join('／')
              const baseOpen = r.baseline
              const actualOpen = r.p.actual_open_date ? parseYmd(r.p.actual_open_date) : null
              return (
                <Fragment key={r.p.id}>
                  <div className="flex border-b border-slate-100 hover:bg-slate-50/60">
                    <div className="sticky left-0 z-10 bg-white px-3 py-1.5 border-r border-slate-100 shrink-0" style={{ width: LABEL_W }}>
                      <div className="flex items-center gap-1.5">
                        <button onClick={() => toggle(r.p.id)} disabled={g.tasks.length === 0} className="w-4 text-slate-400 disabled:opacity-20" aria-label="工程を開く">{open ? '▾' : '▸'}</button>
                        <a href={`/pjb/${r.p.id}/schedule`} className="font-medium text-[13px] text-slate-900 truncate hover:text-blue-600 hover:underline" title={`${nameOf(r.p)}（スケジュールを開く）`}>{nameOf(r.p)}</a>
                      </div>
                      <div className="pl-5 text-[12px] flex flex-wrap gap-x-3">
                        {r.byMonth ? <span className="text-slate-500">納品月 {deliveryText(r.delivery) || '未設定'}</span> : openDiff !== null ? <span className={openDiff > 0 ? 'text-rose-600 font-medium' : 'text-slate-400'}>OPEN {openDiff > 0 ? `+${openDiff}日` : openDiff < 0 ? `−${-openDiff}日` : '±0'}</span> : <span className="text-slate-400">OPEN差異 判定不可</span>}
                        {g.endDiff !== null && <span className={g.endDiff > 0 ? 'text-rose-600 font-medium' : 'text-slate-400'}>工程終了 {g.endDiff > 0 ? `+${g.endDiff}日` : g.endDiff < 0 ? `−${-g.endDiff}日` : '±0'}</span>}
                        {r.affectsOpen && <span className="text-amber-700">OPEN影響のリスク</span>}
                      </div>
                      {gapText && <div className="pl-5 text-[11.5px] text-slate-400 truncate" title={gapText}>{gapText}</div>}
                    </div>
                    <div className="relative shrink-0" style={{ width: range.width, height: 52 }}>
                      <div className="absolute top-0 bottom-0 w-px bg-rose-300" style={{ left: x(today) }} />
                      {g.base && bar(g.base, 'bg-slate-300', 8)}
                      {g.latest && bar(g.latest, 'bg-sky-600', 18)}
                      {g.latest && g.base && g.latest.end > g.base.end && bar({ start: addDays(g.base.end, 1), end: g.latest.end }, 'bg-rose-500', 18)}
                      {g.actual && bar(g.actual, 'bg-slate-800', 28)}
                      <div className="absolute left-0 right-0" style={{ top: 38, height: 14 }}>
                        {baseOpen && diamond(baseOpen, 'border border-slate-400 bg-white', `当初OPEN ${fmtYmdJa(baseOpen)}`)}
                        {r.open && diamond(r.open.date, 'bg-sky-600', `最新OPEN ${r.open.approx ? '約' : ''}${fmtYmdJa(r.open.date)}`)}
                        {actualOpen && diamond(actualOpen, 'bg-slate-800', `実際のOPEN ${fmtYmdJa(actualOpen)}`)}
                        {g.milestones.map(m => m.planned_date && diamond(parseYmd(m.planned_date), m.actual_date ? 'bg-slate-800 scale-75' : 'bg-amber-500 scale-75', `${m.kind === 'その他' ? m.name : m.kind}　予定 ${fmtYmdJa(parseYmd(m.planned_date))}${m.actual_date ? `　実績 ${fmtYmdJa(parseYmd(m.actual_date))}` : '（実績未入力）'}`, m.id))}
                      </div>
                    </div>
                  </div>
                  {open && g.tasks.map(t => (
                    <div key={t.id} className="flex border-b border-slate-50 bg-slate-50/40">
                      <div className="sticky left-0 z-10 bg-slate-50 px-3 py-1 border-r border-slate-100 shrink-0 text-[12px] text-slate-600 truncate" style={{ width: LABEL_W }} title={`${t.category}　${t.name}`}>
                        <span className="pl-5 text-slate-400 mr-1.5">{t.category}</span>{t.name}
                        {t.overdueNoActual && <span className="ml-1.5 text-rose-600" title="予定を過ぎましたが、完了の実績が入っていません">実績未入力</span>}
                      </div>
                      <div className="relative shrink-0" style={{ width: range.width, height: 24 }}>
                        <div className="absolute top-0 bottom-0 w-px bg-rose-200" style={{ left: x(today) }} />
                        {t.base.map((s, i) => bar(s, 'bg-slate-300', 4, 4, `b${i}`))}
                        {t.latest.map((s, i) => bar(s, 'bg-sky-600', 10, 5, `l${i}`))}
                        {t.baseEnd && t.latestEnd && t.latestEnd > t.baseEnd && bar({ start: addDays(t.baseEnd, 1), end: t.latestEnd }, 'bg-rose-500', 10, 5, 'late')}
                        {t.actual && bar(t.actual, 'bg-slate-800', 17, 4)}
                      </div>
                    </div>
                  ))}
                </Fragment>
              )
            })}
          </div>
        </div>
      )}
      <p className="text-[12px] text-slate-400 mt-3 leading-relaxed">
        当初は、スケジュール画面で「基準計画にする」を押した版です（押していない案件は判定不可）。最新は確定版（版が1つだけの案件は、その版）。実績は、スケジュール画面の「実績・基準計画」に入れた日付です。
        予定の日付を過ぎても、実績が入っていない工程は「実績未入力」と表示し、完了とはみなしません。
      </p>
    </div>
  )
}
