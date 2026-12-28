'use client'

import { Fragment, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import TopShell from '../components/TopShell'
import { periodLabelOf, displayNameOf } from '@/lib/pjb/periods'
import { normalizeBusiness, usesDeliveryMonth, BUSINESSES, UNCLASSIFIED } from '@/lib/pjb/constants'
import { monthInputToDate, dateToMonthInput } from '@/lib/pjb/fiscal'
import { hasBudgetKpi } from '@/lib/pjb/calc'
import { useProjectCards } from '@/lib/pjb/useProjectCards'
import { toYmd, parseYmd, diffDays } from '@/lib/pjb/schedule'
import { logActivity } from '@/lib/pjb/activity'
import { recordOpenBaseline, loadBaselines, type Baseline } from '@/lib/pjb/baselines'
import {
  PHASES, HEALTHS, phaseIndex, freshnessOf, lastActivityAt, ageLabel, openDateOf, daysUntil, fmtYmdJa, cycleStart,
  useMeetingData, MEETING_MODES, isClosedStatus, isPendingKind, riskKindLabel, riskIsMajor, riskIsOverdue, riskNeedsDecision, TARGET_MARGIN,
  type Freshness, type Risk, type StatusUpdate,
} from '@/lib/pjb/meeting'
import type { Project } from '@/lib/pjb/types'
import RiskView from './RiskView'
import RiskDrawer from './RiskDrawer'
import MeetingView from './MeetingView'
import ScheduleView from './ScheduleView'
import { useScheduleOverview } from '@/lib/pjb/useScheduleOverview'
import { useAllOrders } from '@/lib/pjb/useAllOrders'
import { alertsForAll } from '@/lib/pjb/controlAlerts'
import { primaryAlerts, unknownAlerts } from '@/lib/pjb/alerts'
import { BIZ_COLOR, nameOf, md, SEV_CLS, kindCls, todayYmd, deliveryText, monthsUntil, monthsLabel, type Row, type Budget } from './shared'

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
type View = 'progress' | 'risk' | 'schedule' | 'meeting'
const VIEWS: Array<[View, string]> = [['progress', '全体進捗'], ['risk', 'リスク管理'], ['schedule', '工程管理'], ['meeting', '会議モード']]

const SORTS = [['open', 'OPEN・納品が近い順'], ['risk', 'リスクが高い順'], ['delay', 'OPENの遅れが大きい順'], ['stale', '更新が古い順']] as const
type SortKey = typeof SORTS[number][0]
type Quick = '' | 'delay' | 'delayrisk' | 'major' | 'overdue' | 'decision' | 'budget'
// 左端の色：赤＝遅れ・期限超過・重大リスク／橙＝注意・リスクあり／紫＝ペンディングのみ
const LEVEL_BAR = ['border-l-transparent', 'border-l-violet-300', 'border-l-amber-400', 'border-l-rose-500']
const PHASE_SHORT = ['設計', '契約', '工事', '検査', 'OPEN']
const signedK = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(Math.round(n / 1000)).toLocaleString('ja-JP')}千円`

export default function MeetingPage() {
  const { ready, riskCols, phase2, phase3, meetings, decisions, projects, updates, risks, autoBy, loading, reload } = useMeetingData()
  const { cards } = useProjectCards(true)
  const ov = useScheduleOverview(true)
  const ordersBy = useAllOrders(true)
  const [view, setView] = useState<View>('progress')
  const [openRiskId, setOpenRiskId] = useState<string | null>(null)
  const [newRisk, setNewRisk] = useState<{ projectId?: string; title?: string } | null>(null)
  const [statuses, setStatuses] = useState<string[]>(['進行中'])
  const [business, setBusiness] = useState('all')
  const [pm, setPm] = useState('all')
  const [onlyStale, setOnlyStale] = useState(false)
  const [quick, setQuick] = useState<Quick>('')
  const [showEmpty, setShowEmpty] = useState(false)   // 記載のない案件（更新・リスク・フェーズ・OPEN予定（納品月）が、どれもない）
  const [expandRisks, setExpandRisks] = useState(false)   // 画面共有のとき、リスクを全件、行の下に開く
  const [sortBy, setSortBy] = useState<SortKey>('open')
  const [layout, setLayout] = useState<'card' | 'table'>('card')   // 一覧の見せ方：カード（初期）／表
  const [openId, setOpenId] = useState<string | null>(null)
  const [fixing, setFixing] = useState(false)
  const now = new Date()

  // ビューはURL（?view=risk）に残す。ページを開き直しても、同じビューで始まる
  useEffect(() => { const v = new URLSearchParams(window.location.search).get('view'); if (v === 'risk' || v === 'schedule' || v === 'meeting' || v === 'progress') setView(v) }, [])
  const chooseView = (v: View) => {
    setView(v); setOpenId(null); setOpenRiskId(null); setNewRisk(null)
    const u = new URL(window.location.href); if (v === 'progress') u.searchParams.delete('view'); else u.searchParams.set('view', v)
    window.history.replaceState(null, '', u.toString())
  }
  useEffect(() => { try { const s = window.localStorage.getItem('pjb-meeting-sort'); if (s === 'open' || s === 'risk' || s === 'stale' || s === 'delay') setSortBy(s) } catch { /* 読めなくても動く */ } }, [])
  useEffect(() => { try { const l = window.localStorage.getItem('pjb-meeting-layout'); if (l === 'card' || l === 'table') setLayout(l) } catch { /* 読めなくても動く */ } }, [])
  const chooseLayout = (l: 'card' | 'table') => { setLayout(l); try { window.localStorage.setItem('pjb-meeting-layout', l) } catch { /* 保存できなくても動く */ } }
  const chooseSort = (s: SortKey) => { setSortBy(s); try { window.localStorage.setItem('pjb-meeting-sort', s) } catch { /* 保存できなくても動く */ } }

  const lastBy = useMemo(() => {
    const m = new Map<string, StatusUpdate>()
    for (const u of updates) if (!m.has(u.project_id)) m.set(u.project_id, u)   // updatesは新しい順
    return m
  }, [updates])
  const openRisks = useMemo(() => risks.filter(r => !isClosedStatus(r.status)), [risks])
  // 案件ごとの、開いているリスク（重要度の高い順 → リスク→ペンディング → 期限の早い順）
  const risksBy = useMemo(() => {
    const m = new Map<string, Risk[]>()
    for (const r of openRisks) m.set(r.project_id, [...(m.get(r.project_id) ?? []), r])
    const rank = (r: Risk) => (r.severity ? 'SABC'.indexOf(r.severity) : 4) * 2 + (isPendingKind(r.kind) ? 1 : 0)
    for (const list of Array.from(m.values())) list.sort((a, b) => rank(a) - rank(b) || (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'))
    return m
  }, [openRisks])
  const cardBy = useMemo(() => new Map(cards.map(c => [c.project.id, c])), [cards])

  const levelOf = (p: Project): 0 | 1 | 2 | 3 => {
    const today = todayYmd()
    const h = p.status === '完了' ? '' : lastBy.get(p.id)?.health   // 完了した案件は、古い「遅れ」は見ない
    const list = risksBy.get(p.id) ?? []
    if (h === '遅れ' || list.some(r => riskIsOverdue(r, today) || riskIsMajor(r))) return 3
    if (h === '注意' || list.some(r => !isPendingKind(r.kind))) return 2
    return list.length > 0 ? 1 : 0
  }

  const businesses = useMemo(() => Array.from(new Set(projects.map(p => normalizeBusiness(p.business)))), [projects])
  const pms = useMemo(() => Array.from(new Set(projects.map(p => p.pm_name || '').filter(Boolean))), [projects])

  // 会議の対象：「追わない」は出さない／「いつも追う」は出す／自動なら、選んだ状態の案件と、リスクが開いている完了の案件
  const hasOpenRisk = useMemo(() => new Set(openRisks.map(r => r.project_id)), [openRisks])
  const inScope = (p: Project) => {
    if (p.meeting_mode === 'off') return false
    if (p.meeting_mode === 'on') return true
    return statuses.includes(p.status) || (p.status === '完了' && hasOpenRisk.has(p.id))
  }
  // 上のバー（事業・担当）で絞った案件
  const scopedProjects = useMemo(() => projects.filter(p =>
    (business === 'all' || normalizeBusiness(p.business) === business)
    && (pm === 'all' || (pm === '__none' ? !p.pm_name : p.pm_name === pm))), [projects, business, pm])
  const scopedIds = useMemo(() => new Set(scopedProjects.map(p => p.id)), [scopedProjects])
  // 会議モードで追う案件（「追わない」は除く）。完了した案件も、リスクが開いていれば含む
  const meetingIds = useMemo(() => new Set(scopedProjects.filter(p => p.meeting_mode !== 'off').map(p => p.id)), [scopedProjects])

  // 全案件の、一覧用の情報（絞り込みの前。会議のスナップショットにも使う）
  const allRows: Row[] = useMemo(() => {
    const today = todayYmd()
    return projects.map(p => {
      const last = lastBy.get(p.id) ?? null
      const list = risksBy.get(p.id) ?? []
      const byMonth = usesDeliveryMonth(p.business)
      const delivery = byMonth ? p.sales_month || null : null
      const open = byMonth ? null : openDateOf(p, autoBy.get(p.id)?.openWeek)
      const baseline = !byMonth && p.baseline_open_date ? parseYmd(p.baseline_open_date) : null
      const diff = open && baseline ? diffDays(baseline, open.date) : null
      const c = cardBy.get(p.id)
      const gap = c && hasBudgetKpi(p.business) && c.totalBudget > 0 ? c.executionBudget - c.totalBudget : null
      const budget: Budget = {
        gap, gapRate: gap !== null && c ? gap / c.totalBudget : null,
        margin: c && c.bnsSell > 0 && c.costBasis !== 'none' ? c.grossMargin : null,
        noCost: !!c && c.bnsSell > 0 && c.costBasis === 'none',
      }
      const budgetBad = p.status !== '完了' && ((budget.gapRate ?? 0) > 0.01 || (budget.margin !== null && budget.margin < TARGET_MARGIN))
      // 完了した案件は、毎週の更新は求めない（リスクがあるから出ているだけ）
      const activityAt = lastActivityAt(last?.created_at ?? null, list)
      const fresh: Freshness | 'na' = p.status === '完了' ? 'na' : freshnessOf(activityAt, now)
      const top = list[0] ?? null
      return {
        p, last, fresh, open, level: levelOf(p), rc: list.filter(r => !isPendingKind(r.kind)).length, pc: list.filter(r => isPendingKind(r.kind)).length,
        empty: !last && list.length === 0 && !autoBy.get(p.id) && !open && !baseline && !delivery,
        byMonth, delivery,
        baseline, diff, budget, budgetBad, top, moreRisks: Math.max(list.length - 1, 0),
        nextAction: (top?.next_action?.trim() || last?.next_action?.trim() || ''),
        activityAt,
        riskNexts: list.filter(r => r.next_action?.trim()).map(r => ({ id: r.id, kindLabel: isPendingKind(r.kind) ? 'ペンディング' : 'リスク', title: r.title, text: r.next_action!.trim() })),
        updNext: last?.next_action?.trim() || '',
        affectsOpen: list.some(r => r.affects_open), overdue: list.some(r => riskIsOverdue(r, today)),
        major: list.some(riskIsMajor), decision: list.some(riskNeedsDecision),
      }
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, lastBy, autoBy, risksBy, cardBy])
  // 対象の案件（上のバーの事業・担当で絞り、会議で追う案件だけ）
  const targetRows = useMemo(() => allRows.filter(r => scopedIds.has(r.p.id) && inScope(r.p)),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [allRows, scopedProjects, statuses, hasOpenRisk])

  // 自動検知（16種）：対象の進行中の案件ごとに判定。保存はしない（判定は、ホームと同じ関数）
  const alertMap = useMemo(() => alertsForAll({ projects, updates, risks, decisions, autoBy, cards, ov, ordersBy }), [projects, updates, risks, decisions, autoBy, cards, ov, ordersBy])
  const alertInfo = useMemo(() => {
    const autos: Array<{ project: Project; alert: ReturnType<typeof primaryAlerts>[number] }> = []
    let unknown = 0
    for (const r of targetRows) {
      const res = alertMap.get(r.p.id)
      if (!res) continue
      for (const a of primaryAlerts(res)) autos.push({ project: r.p, alert: a })
      unknown += unknownAlerts(res).length
    }
    autos.sort((a, b) => (a.alert.level === b.alert.level ? 0 : a.alert.level === 'high' ? -1 : 1))
    return { autos, unknown }
  }, [targetRows, alertMap])

  const { sections, hiddenEmpty } = useMemo(() => {
    let rows = onlyStale ? targetRows.filter(r => r.fresh !== 'fresh' && r.fresh !== 'na') : targetRows
    if (quick === 'delay') rows = rows.filter(r => (r.diff ?? 0) > 0)
    else if (quick === 'delayrisk') rows = rows.filter(r => r.affectsOpen)
    else if (quick === 'major') rows = rows.filter(r => r.major)
    else if (quick === 'overdue') rows = rows.filter(r => r.overdue)
    else if (quick === 'decision') rows = rows.filter(r => r.decision)
    else if (quick === 'budget') rows = rows.filter(r => r.budgetBad)
    // 記載のない案件は隠す（更新が足りない案件を探すときは、隠さない）
    const hideEmpty = !showEmpty && !onlyStale
    const hiddenEmpty = hideEmpty ? rows.filter(r => r.empty).length : 0
    if (hideEmpty) rows = rows.filter(r => !r.empty)

    const time = (r: Row) => (r.open ? r.open.date.getTime() : r.delivery ? parseYmd(r.delivery).getTime() : Infinity)
    const lastAt = (r: Row) => (r.last ? new Date(r.last.created_at).getTime() : 0)
    // 同じ案件の期（group_idが同じ）は、続けて並べる
    const buildUnits = (inBiz: Row[]) => {
      const units = new Map<string, Row[]>()
      for (const r of inBiz) {
        const key = r.p.group_id ?? r.p.id
        units.set(key, [...(units.get(key) ?? []), r])
      }
      const lvl = (u: Row[]) => Math.max(...u.map(r => r.level))
      const cnt = (u: Row[]) => u.reduce((t, r) => t + r.rc + r.pc, 0)
      const dly = (u: Row[]) => Math.max(...u.map(r => r.diff ?? -9999))
      return Array.from(units.values())
        .map(u => u.sort((a, b) => (a.p.period_no ?? 99) - (b.p.period_no ?? 99) || time(a) - time(b)))
        .sort((a, b) => {
          const byOpen = Math.min(...a.map(time)) - Math.min(...b.map(time))
          const key = sortBy === 'risk' ? (lvl(b) - lvl(a)) || (cnt(b) - cnt(a))
            : sortBy === 'delay' ? dly(b) - dly(a)
            : sortBy === 'stale' ? Math.min(...a.map(lastAt)) - Math.min(...b.map(lastAt)) : 0
          return key || (Number.isFinite(byOpen) ? byOpen : 0) || a[0].p.name.localeCompare(b[0].p.name, 'ja')
        })
    }
    // OPEN順のときだけ、事業ごとにまとめる。それ以外は、事業をまたいで1本に並べる
    const sections = (sortBy === 'open' ? [...BUSINESSES, UNCLASSIFIED] : ['']).map(name => {
      const inBiz = name ? rows.filter(r => normalizeBusiness(r.p.business) === name) : rows
      const unitList = buildUnits(inBiz)
      return { name, units: unitList, rows: unitList.flat() }
    }).filter(sec => sec.rows.length > 0)
    return { sections, hiddenEmpty }
  }, [targetRows, onlyStale, quick, showEmpty, sortBy])
  const flat = sortBy !== 'open'

  // 上の数字（対象の案件の分）
  const active = targetRows.filter(r => r.p.status !== '完了')
  const targetIds = new Set(targetRows.map(r => r.p.id))
  const targetRisks = openRisks.filter(r => targetIds.has(r.project_id))
  const today = todayYmd()
  const delayN = active.filter(r => (r.diff ?? 0) > 0).length
  const delayRiskN = active.filter(r => r.affectsOpen).length
  const majorN = targetRisks.filter(riskIsMajor).length
  const overdueN = targetRisks.filter(r => riskIsOverdue(r, today)).length
  const decisionN = targetRisks.filter(riskNeedsDecision).length
  const budgetN = active.filter(r => r.budgetBad).length
  const needUpdate = targetRows.filter(r => r.p.status !== '完了')
  const freshN = needUpdate.filter(r => r.fresh === 'fresh').length
  const needBaseline = phase2 ? active.filter(r => !r.baseline && r.open) : []
  const openProject = openId ? projects.find(p => p.id === openId) ?? null : null
  const openRisk = openRiskId ? risks.find(r => r.id === openRiskId) ?? null : null
  const toggleQuick = (q: Quick) => setQuick(quick === q ? '' : q)

  // 当初OPEN日がまだない案件に、いまのOPEN見込みを「当初」として入れる（入れたあとも、案件ごとに直せる）
  const fixBaselines = async () => {
    if (!window.confirm(`${needBaseline.length}件の案件に、いまのOPEN見込みを「当初OPEN日」として固定します。\n（あとから、案件ごとに日付を直せます）\nよろしいですか？`)) return
    setFixing(true)
    const at = new Date().toISOString()
    const results = await Promise.all(needBaseline.map(r => supabase.from('pjb_projects')
      .update({ baseline_open_date: toYmd(r.open!.date), baseline_open_set_at: at, baseline_open_note: '導入時のOPEN見込みで固定' }).eq('id', r.p.id)))
    setFixing(false)
    const failed = results.find(x => x.error)
    if (failed?.error) alert(`固定できなかった案件があります：${failed.error.message}`)
    // 履歴（パッチ040）にも残す。テーブルがまだなければ、何もしない
    await Promise.all(needBaseline.filter((_, i) => !results[i].error).map(r => recordOpenBaseline(r.p.id, toYmd(r.open!.date), '導入時のOPEN見込みで固定', '移行時点の基準計画')))
    reload()
  }

  // 詳細パネルの外側を押したら閉じる
  const drawerOpen = !!openId || !!openRiskId || !!newRisk
  const closeDrawers = () => { setOpenId(null); setOpenRiskId(null); setNewRisk(null) }
  useEffect(() => {
    if (!drawerOpen) return
    let downInside = false
    const inPanel = (t: EventTarget | null) => t instanceof Element && !!t.closest('[data-meeting-panel]')
    const onDown = (e: MouseEvent) => { downInside = inPanel(e.target) }
    const onClick = (e: MouseEvent) => { if (!downInside && !inPanel(e.target)) closeDrawers() }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeDrawers() }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('click', onClick, true)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('mousedown', onDown, true); window.removeEventListener('click', onClick, true); window.removeEventListener('keydown', onKey) }
  }, [drawerOpen])

  // 主要リスクの並び：ペンディングは後ろ、そのほかは重要度（S→A→B→C→未評価）の順
  const riskOrder = (x: { kind: string; severity?: string | null }) => (isPendingKind(x.kind) ? 10 : 0) + (({ S: 0, A: 1, B: 2, C: 3 } as Record<string, number>)[x.severity ?? ''] ?? 4)
  const COLS = 6
  const renderRow = (r: Row, inGroup: boolean) => {
    const { p, last, fresh, open, level, rc, pc, baseline, diff, budget, riskNexts, updNext, activityAt, delivery } = r
    const months = delivery && p.status !== '完了' ? monthsUntil(delivery, now) : null
    const allRisks = risksBy.get(p.id) ?? []
    const auto = autoBy.get(p.id)
    const pi = phaseIndex(auto?.phase ?? last?.phase)
    const differs = !!auto && !!last?.phase && last.phase !== auto.phase
    const days = open ? daysUntil(open.date, now) : null
    const myRisks = expandRisks ? risksBy.get(p.id) ?? [] : []
    const rowCls = `cursor-pointer hover:bg-slate-50 ${openId === p.id ? 'bg-sky-50' : ''}`
    const sub = [inGroup ? '' : normalizeBusiness(p.business), p.pm_name, p.room_count ? `${p.room_count}室` : '', p.status !== '進行中' ? p.status : ''].filter(Boolean).join('・')
    const done = pi === PHASES.length - 1
    const freshLabel = fresh === 'fresh' ? `更新済（${ageLabel(activityAt, now)}）`
      : fresh === 'na' ? '' : fresh === 'none' ? '未更新' : `未更新（${ageLabel(activityAt, now)}）`
    const openRiskDrawer = (id: string) => { setOpenId(null); setNewRisk(null); setOpenRiskId(id) }
    return (
      <Fragment key={p.id}>
        <tr onClick={() => setOpenId(p.id)} className={`${myRisks.length ? '' : 'border-b border-slate-300'} ${rowCls}`}>
          <td className={`border-l-4 ${LEVEL_BAR[level]} py-2.5 pr-3 ${inGroup ? 'pl-7' : 'pl-3'}`}>
            <a href={`/pjb/${p.id}`} onClick={e => e.stopPropagation()} className="block font-medium text-slate-900 truncate max-w-[210px] hover:text-blue-600 hover:underline" title={`${inGroup ? (periodLabelOf(p) || p.name) : nameOf(p)}（押すと、この案件のページを開きます）`}>{inGroup ? (periodLabelOf(p) || p.name) : nameOf(p)}</a>
            {sub && <div className="text-[12px] text-slate-400 truncate max-w-[210px]">{sub}</div>}
          </td>
          <td className="px-3 py-2.5">
            {pi >= 0 && (
              <>
                <div className="flex gap-0.5">
                  {PHASES.map((ph, i) => <span key={ph} title={ph} className={`h-2.5 flex-1 rounded-sm ${done ? 'bg-emerald-500' : i < pi ? 'bg-sky-300' : i === pi ? 'bg-sky-600' : 'bg-slate-200'}`} />)}
                </div>
                <div className="text-[12.5px] text-slate-800 mt-1 font-medium whitespace-nowrap" title={auto ? `スケジュール「${auto.scheduleName}」${auto.viaOnly ? '（確定の印はなく、版が1つだけのため）' : '（確定）'}から自動` : undefined}>
                  {PHASES[pi]}
                  {differs && <span className="ml-1.5 text-[11px] font-normal text-amber-700" title={`最新の更新では「${last!.phase}」と入力されています`}>更新と違う</span>}
                </div>
              </>
            )}
          </td>
          <td className="px-3 py-2.5 tabular-nums whitespace-nowrap">
            {delivery && (
              <>
                <div className="text-slate-900 font-medium">納品 {deliveryText(delivery)}</div>
                {months !== null && <div className={`text-[12px] ${months === 0 ? 'text-rose-600' : 'text-slate-400'}`}>{monthsLabel(months)}</div>}
              </>
            )}
            {open && (
              <>
                <div className="text-slate-900 font-medium">{open.approx ? '約' : ''}{fmtYmdJa(open.date)}</div>
                <div className={`text-[12px] ${days !== null && days >= 0 && days <= 30 ? 'text-rose-600' : 'text-slate-400'}`}>{days === null ? '' : days < 0 ? `${-days}日経過` : days === 0 ? '本日' : `あと${days}日`}</div>
              </>
            )}
            {baseline && (
              <div className="text-[11.5px] text-slate-400 mt-0.5">
                当初 {fmtYmdJa(baseline)}
                {diff !== null && diff !== 0 && <span className={`ml-1 ${diff > 0 ? 'text-rose-600 font-medium' : 'text-slate-500'}`}>{diff > 0 ? `+${diff}` : `−${-diff}`}日</span>}
              </div>
            )}
          </td>
          <td className="px-3 py-2.5 tabular-nums whitespace-nowrap">
            {budget.gap !== null && budget.gapRate !== null && (
              Math.abs(budget.gapRate) <= 0.01
                ? null
                : <div className={budget.gapRate > 0 ? 'text-rose-600 font-medium' : 'text-slate-500'} title="実行費用 − PJ総予算（プラス＝総予算より上振れ）">総予算 {signedK(budget.gap)}</div>
            )}
            {budget.margin !== null && (
              budget.margin < TARGET_MARGIN
                ? <div className="text-rose-600 text-[12px]" title={`BNS利益率の目標は${TARGET_MARGIN * 100}%`}>利益率 {(budget.margin * 100).toFixed(1)}%（{((budget.margin - TARGET_MARGIN) * 100).toFixed(1).replace('-', '−')}pt）</div>
                : <div className="text-slate-400 text-[12px]">利益率 {(budget.margin * 100).toFixed(1)}%</div>
            )}
            {budget.noCost && <div className="text-slate-400 text-[12px]" title="原価がまだ入っていないため、利益率は出していません">利益率 原価未入力</div>}
          </td>
          <td className="px-3 py-2.5">
            {/* 開いているリスクを、全部・1件ずつ・全文で出す。重要なものを上に、ペンディングは下に */}
            {allRisks.length > 0 && (
              <div className="max-w-[400px] divide-y divide-slate-200">
                {[...allRisks].sort((a, b) => riskOrder(a) - riskOrder(b)).map(x => {
                  const pending = isPendingKind(x.kind)
                  const kindText = pending ? 'ペンディング' : x.kind && riskKindLabel(x.kind) !== 'リスク（区分未選択）' && x.kind !== 'リスク' ? x.kind : ''
                  return (
                    <div key={x.id} onClick={e => { e.stopPropagation(); openRiskDrawer(x.id) }} className={`flex items-start gap-1.5 hover:underline cursor-pointer leading-snug py-1.5 first:pt-0 last:pb-0 ${pending ? 'text-slate-500' : 'text-slate-800'}`} title="押すと、このリスクの詳細を開きます">
                      {x.severity ? <span className={`shrink-0 w-5 text-center py-0.5 rounded border text-[11px] font-semibold ${SEV_CLS[x.severity] ?? ''}`}>{x.severity}</span> : <span className="shrink-0 w-5" />}
                      <span className="whitespace-pre-wrap break-words">
                        {kindText && <span className={`mr-1.5 text-[11px] font-medium ${pending ? 'text-violet-600' : 'text-orange-700'}`}>{kindText}</span>}
                        {x.title}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}
          </td>
          <td className="px-3 py-2.5 text-slate-700">
            <div className="min-w-[240px] max-w-[340px]">
              <div className="flex flex-wrap items-center gap-1.5">
                {last && <span className={`inline-block px-2 py-0.5 rounded-md border text-[12px] ${HEALTH_CLS[last.health] ?? ''}`}>{last.health}</span>}
                {freshLabel && <span className={`text-[11.5px] whitespace-nowrap ${fresh === 'fresh' ? 'text-emerald-700' : 'text-rose-600'}`}>{freshLabel}</span>}
              </div>
              {(riskNexts.length > 0 || updNext) && (
                <div className="mt-1.5 divide-y divide-slate-200">
                  {riskNexts.map(n => (
                    <div key={n.id} className="py-1.5 first:pt-0 last:pb-0 leading-snug">
                      <div className="text-[11px] text-slate-400 truncate" title={`${n.kindLabel}「${n.title}」のネクストアクション`}>次の一手（{n.kindLabel}：{n.title}）</div>
                      <div className="text-slate-900 whitespace-pre-wrap break-words">{n.text}</div>
                    </div>
                  ))}
                  {updNext && (
                    <div className="py-1.5 first:pt-0 last:pb-0 leading-snug">
                      <div className="text-[11px] text-slate-400">次の一手（案件の更新）</div>
                      <div className="text-slate-900 whitespace-pre-wrap break-words">{updNext}</div>
                    </div>
                  )}
                </div>
              )}
              {last?.body && <div className="mt-1 text-[12px] text-slate-500 leading-snug line-clamp-2" title={last.body}>{last.body}</div>}
            </div>
          </td>
        </tr>
        {myRisks.length > 0 && (
          <tr onClick={() => setOpenId(p.id)} className={`border-b border-slate-300 ${rowCls}`}>
            <td colSpan={COLS} className={`border-l-4 ${LEVEL_BAR[level]} pb-2.5 pr-3 ${inGroup ? 'pl-7' : 'pl-3'}`}>
              <div className="grid gap-1 rounded-md bg-rose-50/50 px-3 py-2">
                {myRisks.map(x => {
                  const late = riskIsOverdue(x, today)
                  return (
                    <div key={x.id} onClick={e => { e.stopPropagation(); openRiskDrawer(x.id) }} className="flex items-start gap-2 text-[12.5px] leading-snug hover:bg-rose-100/60 rounded cursor-pointer" title="押すと、このリスクの詳細を開きます">
                      {x.severity && <span className={`shrink-0 px-1.5 py-0.5 rounded border text-[11px] font-semibold ${SEV_CLS[x.severity] ?? ''}`}>{x.severity}</span>}
                      <span className={`shrink-0 px-1.5 py-0.5 rounded border text-[11px] ${kindCls(x.kind)}`}>{isPendingKind(x.kind) ? 'ペンディング' : riskKindLabel(x.kind)}</span>
                      <span className="text-slate-800 whitespace-pre-wrap">{x.title}</span>
                      <span className={`shrink-0 ${late ? 'text-rose-600 font-medium' : 'text-slate-400'}`}>{x.status !== '対応中' ? `${x.status}　` : ''}{x.owner ? `担当 ${x.owner}　` : ''}{x.due_date ? `期限 ${x.due_date.slice(5).replace('-', '/')}${late ? '（超過）' : ''}` : ''}</span>
                    </div>
                  )
                })}
              </div>
            </td>
          </tr>
        )}
      </Fragment>
    )
  }

  // カード表示：1案件を1枚に。項目名をつけて、リスクと次の一手は全文で出す
  const renderCard = (r: Row, inGroup: boolean) => {
    const { p, last, fresh, open, level, baseline, diff, budget, riskNexts, updNext, activityAt, byMonth, delivery } = r
    const months = delivery && p.status !== '完了' ? monthsUntil(delivery, now) : null
    const nextAction = riskNexts[0]?.text || updNext
    const allRisks = risksBy.get(p.id) ?? []
    const auto = autoBy.get(p.id)
    const pi = phaseIndex(auto?.phase ?? last?.phase)
    const differs = !!auto && !!last?.phase && last.phase !== auto.phase
    const days = open ? daysUntil(open.date, now) : null
    const done = pi === PHASES.length - 1
    const sub = [inGroup ? '' : normalizeBusiness(p.business), p.pm_name, p.room_count ? `${p.room_count}室` : '', p.status !== '進行中' ? p.status : ''].filter(Boolean).join('・')
    const freshLabel = fresh === 'fresh' ? `更新済（${ageLabel(activityAt, now)}）`
      : fresh === 'na' ? '' : fresh === 'none' ? '未更新' : `未更新（${ageLabel(activityAt, now)}）`
    const openRiskDrawer = (id: string) => { setOpenId(null); setNewRisk(null); setOpenRiskId(id) }
    const label = 'text-[11.5px] text-slate-400 mb-1'
    const budgetOver = budget.gap !== null && budget.gapRate !== null && Math.abs(budget.gapRate) > 0.01
    return (
      <div key={p.id} onClick={() => setOpenId(p.id)} className={`cursor-pointer rounded-xl border border-slate-300 border-l-4 ${LEVEL_BAR[level]} bg-white hover:shadow-sm overflow-hidden ${openId === p.id ? 'ring-2 ring-sky-300' : ''}`}>
        <div className="flex items-start gap-2 px-4 py-3 border-b border-slate-200">
          <div className="min-w-0 flex-1">
            <a href={`/pjb/${p.id}`} onClick={e => e.stopPropagation()} className="block text-[15px] font-semibold text-slate-900 hover:text-blue-600 hover:underline" title="押すと、この案件のページを開きます">{inGroup ? (periodLabelOf(p) || p.name) : nameOf(p)}</a>
            {sub && <div className="text-[12.5px] text-slate-500">{sub}</div>}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
            {last && <span className={`inline-block px-2 py-0.5 rounded-md border text-[12px] ${HEALTH_CLS[last.health] ?? ''}`}>{last.health}</span>}
            {freshLabel && <span className={`text-[11.5px] whitespace-nowrap ${fresh === 'fresh' ? 'text-emerald-700' : 'text-rose-600'}`}>{freshLabel}</span>}
          </div>
        </div>
        <div className="grid grid-cols-3 divide-x divide-slate-200 text-[13px]">
          <div className="px-4 py-3">
            <div className={label}>進行</div>
            {pi >= 0 ? (
              <>
                <div className="flex gap-0.5">
                  {PHASES.map((ph, i) => <span key={ph} title={ph} className={`h-2.5 flex-1 rounded-sm ${done ? 'bg-emerald-500' : i < pi ? 'bg-sky-300' : i === pi ? 'bg-sky-600' : 'bg-slate-200'}`} />)}
                </div>
                <div className="mt-1 font-medium text-slate-800" title={auto ? `スケジュール「${auto.scheduleName}」${auto.viaOnly ? '（確定の印はなく、版が1つだけのため）' : '（確定）'}から自動` : undefined}>
                  {PHASES[pi]}
                  {differs && <span className="ml-1.5 text-[11px] font-normal text-amber-700" title={`最新の更新では「${last!.phase}」と入力されています`}>更新と違う</span>}
                </div>
              </>
            ) : <div className="text-slate-300">—</div>}
          </div>
          <div className="px-4 py-3 tabular-nums">
            <div className={label}>{byMonth ? '納品月' : 'OPEN見込み'}</div>
            {delivery ? (
              <>
                <div className="font-medium text-slate-900">{deliveryText(delivery)}</div>
                {months !== null && <div className={`text-[12px] ${months === 0 ? 'text-rose-600' : 'text-slate-500'}`}>{monthsLabel(months)}</div>}
              </>
            ) : open ? (
              <>
                <div className="font-medium text-slate-900">{open.approx ? '約' : ''}{fmtYmdJa(open.date)}</div>
                <div className={`text-[12px] ${days !== null && days >= 0 && days <= 30 ? 'text-rose-600' : 'text-slate-500'}`}>{days === null ? '' : days < 0 ? `${-days}日経過` : days === 0 ? '本日' : `あと${days}日`}</div>
              </>
            ) : <div className="text-slate-300">—</div>}
            {baseline && (
              <div className="text-[11.5px] text-slate-400 mt-0.5">
                当初 {fmtYmdJa(baseline)}
                {diff !== null && diff !== 0 && <span className={`ml-1 ${diff > 0 ? 'text-rose-600 font-medium' : 'text-slate-500'}`}>{diff > 0 ? `+${diff}` : `−${-diff}`}日</span>}
              </div>
            )}
          </div>
          <div className="px-4 py-3 tabular-nums">
            <div className={label}>予算</div>
            {budget.gap !== null && budget.gapRate !== null && (
              <div className={budgetOver ? (budget.gapRate > 0 ? 'text-rose-600 font-medium' : 'text-slate-700') : 'text-slate-700'} title="実行費用 − PJ総予算（プラス＝総予算より上振れ）">
                総予算 {budgetOver ? signedK(budget.gap) : '±1%以内'}
              </div>
            )}
            {budget.margin !== null && (
              <div className={budget.margin < TARGET_MARGIN ? 'text-rose-600' : 'text-slate-700'} title={`BNS利益率の目標は${TARGET_MARGIN * 100}%`}>
                利益率 {(budget.margin * 100).toFixed(1)}%{budget.margin < TARGET_MARGIN && `（${((budget.margin - TARGET_MARGIN) * 100).toFixed(1).replace('-', '−')}pt）`}
              </div>
            )}
            {budget.noCost && <div className="text-slate-400" title="原価がまだ入っていないため、利益率は出していません">利益率 原価未入力</div>}
            {budget.gap === null && budget.margin === null && !budget.noCost && <div className="text-slate-300">—</div>}
          </div>
        </div>
        {allRisks.length > 0 && (
          <div className="px-4 py-3 border-t border-slate-200">
            <div className={label}>リスク（{allRisks.length}件）</div>
            <div className="divide-y divide-slate-100">
              {[...allRisks].sort((a, b) => riskOrder(a) - riskOrder(b)).map(x => {
                const pending = isPendingKind(x.kind)
                const kindText = pending ? 'ペンディング' : x.kind && riskKindLabel(x.kind) !== 'リスク（区分未選択）' && x.kind !== 'リスク' ? x.kind : ''
                const late = riskIsOverdue(x, todayYmd())
                return (
                  <div key={x.id} onClick={e => { e.stopPropagation(); openRiskDrawer(x.id) }} className={`flex items-start gap-2 py-1.5 first:pt-0 last:pb-0 leading-snug cursor-pointer hover:underline text-[13px] ${pending ? 'text-slate-500' : 'text-slate-800'}`} title="押すと、このリスクの詳細を開きます">
                    {x.severity ? <span className={`shrink-0 w-5 text-center py-0.5 rounded border text-[11px] font-semibold ${SEV_CLS[x.severity] ?? ''}`}>{x.severity}</span> : <span className="shrink-0 w-5" />}
                    <span className="flex-1 whitespace-pre-wrap break-words">
                      {kindText && <span className={`mr-1.5 text-[11px] font-medium ${pending ? 'text-violet-600' : 'text-orange-700'}`}>{kindText}</span>}
                      {x.title}
                    </span>
                    {(late || x.due_date) && <span className={`shrink-0 text-[11.5px] ${late ? 'text-rose-600 font-medium' : 'text-slate-400'}`}>{x.due_date ? `期限 ${x.due_date.slice(5).replace('-', '/')}${late ? '（超過）' : ''}` : ''}</span>}
                  </div>
                )
              })}
            </div>
          </div>
        )}
        {(riskNexts.length > 0 || updNext || last?.body) && (
          <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 text-[13px] leading-snug">
            {riskNexts.map((n, i) => (<div key={n.id} className={i > 0 ? 'mt-2 pt-2 border-t border-slate-200' : ''}><div className={label}>次の一手（{n.kindLabel}：{n.title}）</div><div className="text-slate-900 whitespace-pre-wrap break-words">{n.text}</div></div>))}
            {updNext && (<><div className={`${label} ${riskNexts.length > 0 ? 'mt-2 pt-2 border-t border-slate-200' : ''}`}>次の一手（案件の更新）</div><div className="text-slate-900 whitespace-pre-wrap break-words">{updNext}</div></>)}
            {last?.body && <div className={`${nextAction ? 'mt-2' : ''} text-slate-500 whitespace-pre-wrap break-words`}><span className="mr-1 text-[11.5px] text-slate-400">ひと言</span>{last.body}</div>}
          </div>
        )}
      </div>
    )
  }

  const chip = (on: boolean) => `px-3 py-1.5 rounded-full border text-[13px] whitespace-nowrap ${on ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'}`

  return (
    <TopShell active="meeting">
      <div className="p-4 lg:p-6 max-w-[1800px]">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 mb-3">
          <h1 className="text-[20px] font-semibold text-slate-900">全体会議</h1>
          <span className="text-[13px] text-slate-500">毎週水曜の全体会議／火曜の定例までに、各案件の更新を入れてください（週の区切り：水曜18時）</span>
        </div>

        {!ready && !loading && (
          <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-[13px] px-3 py-2.5 leading-relaxed">
            更新とリスクを保存するテーブルがまだありません。Supabase の SQL Editor で、<b>supabase-pj-budget-patch-034.sql</b> を実行してください（実行したら、このページを再読み込みします）。
          </div>
        )}

        <div className="flex flex-wrap items-center gap-x-1 gap-y-2 mb-3 border-b border-slate-200">
          {VIEWS.map(([v, label]) => {
            const n = v === 'risk' ? openRisks.length : 0
            return (
              <button key={v} onClick={() => chooseView(v)} className={`px-4 py-2 text-[14px] -mb-px border-b-2 ${view === v ? 'border-slate-900 text-slate-900 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
                {label}{n > 0 && <span className={`ml-1.5 text-[12px] tabular-nums ${view === v ? 'text-rose-600' : 'text-slate-400'}`}>{n}</span>}
              </button>
            )
          })}
          <div className="ml-auto flex flex-wrap items-center gap-2 pb-1.5">
            <select value={business} onChange={e => setBusiness(e.target.value)} className={`px-3 py-1.5 rounded-lg border text-[13px] ${business !== 'all' ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-300 bg-white'}`}>
              <option value="all">事業：すべて</option>
              {businesses.map(b => <option key={b} value={b}>{b}</option>)}
            </select>
            <select value={pm} onChange={e => setPm(e.target.value)} className={`px-3 py-1.5 rounded-lg border text-[13px] ${pm !== 'all' ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-300 bg-white'}`}>
              <option value="all">担当：すべて</option>
              {pms.map(b => <option key={b} value={b}>{b}</option>)}
              <option value="__none">担当が未設定</option>
            </select>
          </div>
        </div>

        {view === 'risk' && (
          <RiskView projects={scopedProjects} risks={risks} cols={riskCols} onOpenRisk={id => { setOpenId(null); setNewRisk(null); setOpenRiskId(id) }} onNew={() => { setOpenId(null); setOpenRiskId(null); setNewRisk({}) }} autos={alertInfo.autos} unknownCount={alertInfo.unknown} onPromote={a => { setOpenId(null); setOpenRiskId(null); setNewRisk({ projectId: a.project.id, title: `${a.alert.label}：${a.alert.detail}` }) }} />
        )}
        {view === 'meeting' && (
          <MeetingView projects={projects} scopedIds={meetingIds} rows={allRows} risks={risks} riskCols={riskCols} phase3={phase3} meetings={meetings} decisions={decisions}
            onChanged={reload} onOpenRisk={id => { setOpenId(null); setNewRisk(null); setOpenRiskId(id) }} onOpenProject={id => { setOpenRiskId(null); setNewRisk(null); setOpenId(id) }} />
        )}
        {view === 'schedule' && <ScheduleView rows={targetRows} ov={ov} />}

        {view === 'progress' && (<>
        {!phase2 && !loading && (
          <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-[13px] px-3 py-2.5 leading-relaxed">
            「当初OPEN日」「差異」「ネクストアクション」を使うには、Supabase の SQL Editor で <b>supabase-pj-budget-patch-038.sql</b> を実行してください（実行したら、このページを再読み込みします）。
          </div>
        )}
        {needBaseline.length > 0 && (
          <div className="mb-3 rounded-lg border border-sky-200 bg-sky-50 text-sky-900 text-[13px] px-3 py-2.5 flex flex-wrap items-center gap-3">
            <span>OPEN見込みがあるのに、当初OPEN日がない案件が {needBaseline.length}件 あります。いまの見込みを「当初」として固定すると、これ以降のずれが「差異」に出ます。</span>
            <button onClick={fixBaselines} disabled={fixing} className="px-3 py-1.5 rounded-lg bg-sky-700 text-white text-[13px] disabled:opacity-40">{fixing ? '固定中…' : `いまの見込みで固定する（${needBaseline.length}件）`}</button>
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2 mb-3">
          <Tile label="対象の案件" value={`${targetRows.length}`} />
          <Tile label="開業遅延" value={`${delayN}`} sub="最新見込み＞当初" tone={delayN > 0 ? 'bad' : undefined} active={quick === 'delay'} onClick={() => toggleQuick('delay')} />
          <Tile label="開業遅延リスク" value={`${delayRiskN}`} sub="開業に影響するリスクあり" tone={delayRiskN > 0 ? 'bad' : undefined} active={quick === 'delayrisk'} onClick={() => toggleQuick('delayrisk')} />
          <Tile label="重大リスク" value={`${majorN}`} sub="S・A（件）" tone={majorN > 0 ? 'bad' : undefined} active={quick === 'major'} onClick={() => toggleQuick('major')} />
          <Tile label="期限超過" value={`${overdueN}`} sub="リスクの期限（件）" tone={overdueN > 0 ? 'bad' : undefined} active={quick === 'overdue'} onClick={() => toggleQuick('overdue')} />
          <Tile label="判断待ち" value={`${decisionN}`} sub="判断が必要な事項（件）" tone={decisionN > 0 ? 'warn' : undefined} active={quick === 'decision'} onClick={() => toggleQuick('decision')} />
          <Tile label="今週の更新" value={`${freshN} / ${needUpdate.length}`} sub="押すと、未更新だけ" tone={freshN === needUpdate.length ? 'ok' : 'warn'} active={onlyStale} onClick={() => setOnlyStale(!onlyStale)} />
        </div>

        <div className="flex flex-wrap items-center gap-2 mb-3">
          {STATUS_CHIPS.map(s => (
            <button key={s} className={chip(statuses.includes(s))} onClick={() => setStatuses(statuses.includes(s) ? statuses.filter(x => x !== s) : [...statuses, s])}>{s}</button>
          ))}
          <span className="w-px h-6 bg-slate-200 mx-1" />
          <span className="inline-flex rounded-full border border-slate-300 overflow-hidden text-[13px]" role="group" aria-label="一覧の見せ方">
            {([['card', 'カード'], ['table', '表']] as const).map(([v, l]) => (
              <button key={v} onClick={() => chooseLayout(v)} className={`px-3 py-1.5 ${layout === v ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>{l}</button>
            ))}
          </span>
          <select value={sortBy} onChange={e => chooseSort(e.target.value as SortKey)} className={`px-3 py-1.5 rounded-lg border text-[13px] ${sortBy !== 'open' ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-300 bg-white'}`} title="OPEN順以外にすると、事業をまたいで1本に並びます">
            {SORTS.map(([v, label]) => <option key={v} value={v}>並び順：{label}</option>)}
          </select>
          <button className={chip(quick === 'budget')} onClick={() => toggleQuick('budget')} title="総予算を1%より超えている、または、BNS利益率が目標の5%に届いていない案件">予算に差異がある案件（{budgetN}）</button>
          {layout === 'table' && (<button className={chip(expandRisks)} onClick={() => setExpandRisks(!expandRisks)} title="画面共有のとき、リスクを全件、行の下に開きます">リスクを全件開く</button>)}
          <select value="" onChange={e => { if (e.target.value) setOpenId(e.target.value) }} className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-[13px]" title="一覧に出ていない案件（完了など）に、リスクやコメントを足すときに選びます">
            <option value="">一覧にない案件を開く…</option>
            {projects.filter(p => !inScope(p)).map(p => <option key={p.id} value={p.id}>{nameOf(p)}（{p.status}{p.meeting_mode === 'off' ? '・追わない' : ''}）</option>)}
          </select>
        </div>

        {layout === 'card' ? (
          <div className="grid gap-5">
            {loading && <div className="text-center text-slate-400 py-10">読み込み中…</div>}
            {!loading && sections.length === 0 && <div className="text-center text-slate-400 py-10">該当する案件がありません</div>}
            {sections.map(sec => (
              <section key={sec.name || 'all'}>
                {sec.name && (
                  <div className="flex flex-wrap items-baseline gap-x-3 mb-2 pb-1.5 border-b-2 border-slate-300">
                    <span className="inline-block w-2.5 h-2.5 rounded-full self-center" style={{ backgroundColor: BIZ_COLOR[sec.name] ?? '#94A3B8' }} />
                    <span className="text-[16px] font-bold text-slate-900">{sec.name}</span>
                    <span className="text-[12.5px] text-slate-500">{sec.rows.length}件　今週の更新 {sec.rows.filter(r => r.fresh === 'fresh').length}/{sec.rows.filter(r => r.fresh !== 'na').length}　開いているリスク {sec.rows.reduce((n, r) => n + r.rc + r.pc, 0)}件</span>
                  </div>
                )}
                <div className="grid gap-3 xl:grid-cols-2">
                  {sec.units.map(unit => {
                    const grouped = unit.length > 1 && !!unit[0].p.group_id
                    return grouped ? (
                      <div key={unit[0].p.group_id ?? unit[0].p.id} className="rounded-xl bg-slate-100/70 p-3 xl:col-span-2">
                        <div className="text-[14px] font-semibold text-slate-900 mb-2">{displayNameOf(unit[0].p)}<span className="ml-2 text-[12px] font-normal text-slate-500">{unit.length}期</span></div>
                        <div className="grid gap-3 xl:grid-cols-2">{unit.map(r => renderCard(r, true))}</div>
                      </div>
                    ) : renderCard(unit[0], false)
                  })}
                </div>
              </section>
            ))}
          </div>
        ) : (
        <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-[13px] min-w-[1180px] [&_td]:align-top [&_td+td]:border-l [&_td+td]:border-slate-200 [&_th+th]:border-l [&_th+th]:border-slate-200">
            <thead>
              <tr className="text-left text-slate-500 bg-slate-50 border-b border-slate-200">
                <th className="border-l-4 border-l-transparent pl-3 pr-3 py-2.5 font-medium w-[230px]">案件</th>
                <th className="px-3 py-2.5 font-medium w-[190px]">
                  <div>進行</div>
                  <div className="flex gap-0.5 text-[10px] font-normal text-slate-400 mt-0.5">{PHASE_SHORT.map(s => <span key={s} className="flex-1 text-center">{s}</span>)}</div>
                </th>
                <th className="px-3 py-2.5 font-medium w-[150px]">OPEN（見込み）／納品月</th>
                <th className="px-3 py-2.5 font-medium w-[170px]">予算</th>
                <th className="px-3 py-2.5 font-medium w-[380px]">主要リスク</th>
                <th className="px-3 py-2.5 font-medium">状態・次の一手</th>
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={COLS} className="text-center text-slate-400 py-10">読み込み中…</td></tr>}
              {!loading && sections.length === 0 && <tr><td colSpan={COLS} className="text-center text-slate-400 py-10">該当する案件がありません</td></tr>}
              {sections.map(sec => (
                <Fragment key={sec.name || 'all'}>
                  {sec.name && (
                    <tr className="bg-slate-50 border-y border-slate-200">
                      <td colSpan={COLS} className="px-3 py-2">
                        <span className="inline-block w-2 h-2 rounded-full mr-2 align-middle" style={{ backgroundColor: BIZ_COLOR[sec.name] ?? '#94A3B8' }} />
                        <span className="text-[14px] font-bold text-slate-900">{sec.name}</span>
                        <span className="ml-3 text-[12.5px] text-slate-500">{sec.rows.length}件　今週の更新 {sec.rows.filter(r => r.fresh === 'fresh').length}/{sec.rows.filter(r => r.fresh !== 'na').length}　開いているリスク {sec.rows.reduce((t, r) => t + r.rc + r.pc, 0)}件</span>
                      </td>
                    </tr>
                  )}
                  {sec.units.map(unit => {
                    const grouped = unit.length > 1 && !!unit[0].p.group_id
                    return (
                      <Fragment key={unit[0].p.group_id ?? unit[0].p.id}>
                        {grouped && (
                          <tr className="border-b border-slate-100">
                            <td colSpan={COLS} className="pl-3 pr-3 pt-2.5 pb-0.5 text-[13px] font-semibold text-slate-900">{displayNameOf(unit[0].p)}<span className="ml-2 text-[12px] font-normal text-slate-400">{unit.length}期{flat ? `・${normalizeBusiness(unit[0].p.business)}` : ''}</span></td>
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
        )}
        {hiddenEmpty > 0 && (
          <div className="mt-2 text-[12.5px] text-slate-500">
            更新・リスク・フェーズ・OPEN予定（納品月）が、どれも未記載の案件・期が {hiddenEmpty}件 あるため、隠しています。
            <button onClick={() => setShowEmpty(true)} className="ml-2 underline text-slate-600">表示する</button>
          </div>
        )}
        {showEmpty && !onlyStale && (
          <div className="mt-2 text-[12.5px] text-slate-500">未記載の案件も表示しています。<button onClick={() => setShowEmpty(false)} className="ml-2 underline text-slate-600">隠す</button></div>
        )}
        <p className="text-[12px] text-slate-400 mt-2 leading-relaxed">
          行を押すと、更新の入力・当初OPEN日の編集ができます。主要リスクを押すと、そのリスクの詳細が開きます。左端の色：赤＝状態が「遅れ」・期限超過・重大（S・A）のリスクあり／橙＝「注意」またはリスクあり／紫＝ペンディングのみ。
          差異＝最新OPEN見込み − 当初OPEN日（＋は遅れ）。予算＝実行費用 − PJ総予算（＋は上振れ。±1%以内は差なし。予実管理の対象事業のみ）と、BNS利益率（目標{TARGET_MARGIN * 100}%）。
          フェーズは、確定した概算スケジュールの、今日の週の工程から自動で決まります。OPEN見込みは、入居前スケジュールの基準OPEN日、なければ概算スケジュールのOPEN週の初日（約）です。Setup Officeは、OPEN日を使わず、売上月を「納品月」として表示します。「今週の更新済」は、今週（{md(cycleStart(now).toISOString())} 18時から）に、案件の更新を保存したか、その案件のリスク・ペンディングを更新（ネクストの入力など）したこと。
        </p>
        </>)}
      </div>

      {openProject && (
        <Panel
          key={openProject.id}
          project={openProject}
          updates={updates.filter(u => u.project_id === openProject.id)}
          risks={risks.filter(r => r.project_id === openProject.id)}
          ready={ready}
          phase2={phase2}
          latestOpen={openDateOf(openProject, autoBy.get(openProject.id)?.openWeek)}
          autoPhase={autoBy.get(openProject.id)?.phase ?? null}
          onChanged={reload}
          onClose={() => setOpenId(null)}
          onOpenRisk={id => { setOpenId(null); setOpenRiskId(id) }}
          onNewRisk={() => { setOpenId(null); setNewRisk({ projectId: openProject.id }) }}
        />
      )}
      {openRisk && (
        <RiskDrawer key={openRisk.id} risk={openRisk} projects={projects} full={riskCols} onChanged={reload} onCreated={() => {}} onClose={closeDrawers} />
      )}
      {newRisk && (
        <RiskDrawer key="new" risk={null} projects={projects} defaultProjectId={newRisk.projectId} initialTitle={newRisk.title} full={riskCols} onChanged={reload} onCreated={id => { setNewRisk(null); setOpenRiskId(id) }} onClose={closeDrawers} />
      )}
    </TopShell>
  )
}

function Tile({ label, value, sub, tone, active, onClick }: { label: string; value: string; sub?: string; tone?: 'ok' | 'warn' | 'bad'; active?: boolean; onClick?: () => void }) {
  const cls = tone === 'bad' ? 'text-rose-600' : tone === 'warn' ? 'text-amber-600' : tone === 'ok' ? 'text-emerald-600' : 'text-slate-900'
  const base = `text-left bg-white rounded-lg border px-3 py-2 ${active ? 'border-slate-900 ring-1 ring-slate-900' : 'border-slate-200'} ${onClick ? 'cursor-pointer hover:bg-slate-50' : ''}`
  const body = (
    <>
      <div className="text-[12px] text-slate-500 whitespace-nowrap">{label}</div>
      <div className={`text-[20px] leading-tight font-semibold tabular-nums ${cls}`}>{value}</div>
      {sub && <div className="text-[11px] text-slate-400 truncate">{sub}</div>}
    </>
  )
  return onClick ? <button type="button" onClick={onClick} className={base}>{body}</button> : <div className={base}>{body}</div>
}

// 案件の詳細パネルから、横に開く画面
type SideKey = 'overview' | 'schedule' | 'budget' | 'risks'
const SIDE_TABS: Array<{ key: SideKey; label: string; path: string }> = [
  { key: 'overview', label: '案件ページ', path: '' },
  { key: 'schedule', label: 'スケジュール', path: '/schedule' },
  { key: 'budget', label: '予実管理', path: '/budget' },
  { key: 'risks', label: 'リスク・決定', path: '/risks' },
]

// ---- 案件の詳細パネル（更新の入力・リスク／ペンディング・履歴）----
function Panel({ project, updates, risks, ready, phase2, latestOpen, autoPhase, onChanged, onClose, onOpenRisk, onNewRisk }: {
  project: Project; updates: StatusUpdate[]; risks: Risk[]; ready: boolean; phase2: boolean; latestOpen: ReturnType<typeof openDateOf>; autoPhase: string | null; onChanged: () => void; onClose: () => void
  onOpenRisk: (id: string) => void; onNewRisk: () => void
}) {
  const last = updates[0]
  const [phase, setPhase] = useState(autoPhase ?? last?.phase ?? '')
  const [health, setHealth] = useState(last?.health ?? '順調')
  const [body, setBody] = useState('')
  const [author, setAuthor] = useState(project.pm_name || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showDone, setShowDone] = useState(false)
  // 「案件ページ」「スケジュール」「予実管理」「リスク・決定」を押したら、ページを移動せず、このパネルの左に横並びで開く
  const [side, setSide] = useState<SideKey | null>(null)
  const showSched = side !== null
  // スケジュールの横幅（px）。左の縁をつかんで動かす。決めた幅は覚えておく
  const [schedW, setSchedW] = useState<number | null>(null)
  const [schedDrag, setSchedDrag] = useState(false)
  useEffect(() => { try { const v = Number(localStorage.getItem('pjb-meeting-sched-w')); if (v >= 360) setSchedW(v) } catch { /* 読めなくても動く */ } }, [])
  const clampW = (w: number) => Math.max(360, Math.min(w, window.innerWidth - 120))
  const open = latestOpen
  const [nextAction, setNextAction] = useState('')
  const [baseDate, setBaseDate] = useState(project.baseline_open_date ?? '')
  const [baseNote, setBaseNote] = useState(project.baseline_open_note ?? '')
  const [baseBusy, setBaseBusy] = useState(false)
  const [hist, setHist] = useState<Baseline[]>([])
  const [histTick, setHistTick] = useState(0)
  useEffect(() => { loadBaselines(project.id, 'open').then(r => setHist(r.list)) }, [project.id, histTick])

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
    const { error: e } = await supabase.from('pjb_status_updates').insert({ project_id: project.id, phase, health, body: body.trim(), author: author.trim(), ...(phase2 ? { next_action: nextAction.trim() } : {}) })
    setBusy(false)
    if (e) { setError(`保存できませんでした：${e.message}`); return }
    setBody('')
    setNextAction('')
    onChanged()
  }

  // 当初OPEN日：いまの見込みで固定する／日付を直す／空にする。直した日時と、前の日付は、操作ログに残す
  const saveBaseline = async (date: string) => {
    setBaseBusy(true)
    const { error: e } = await supabase.from('pjb_projects').update({
      baseline_open_date: date || null, baseline_open_set_at: date ? new Date().toISOString() : null, baseline_open_note: baseNote.trim(),
    }).eq('id', project.id)
    setBaseBusy(false)
    if (e) { alert(`保存できませんでした：${e.message}`); return }
    await logActivity({ projectId: project.id, action: 'update', entityType: 'project', entityLabel: '当初OPEN日', before: project.baseline_open_date ?? '', after: date })
    const h = await recordOpenBaseline(project.id, date || null, baseNote.trim(), !date ? '当初OPEN日を空にした' : project.baseline_open_date ? '当初OPEN日を見直し' : '当初OPEN日として固定')
    if (!h.ok && !h.missing) alert(`当初OPEN日は保存しましたが、履歴に残せませんでした：${h.error}`)
    setBaseDate(date)
    setHistTick(n => n + 1)
    onChanged()
  }

  // 最新OPEN見込み：案件の「基準OPEN日」（入居前スケジュールの画面と同じ項目）。空にすると、概算スケジュールのOPEN週に戻る
  const [openInput, setOpenInput] = useState(project.open_date ?? '')
  const saveOpenDate = async () => {
    setBaseBusy(true)
    const { error: e } = await supabase.from('pjb_projects').update({ open_date: openInput || null }).eq('id', project.id)
    setBaseBusy(false)
    if (e) { alert(`保存できませんでした：${e.message}`); return }
    await logActivity({ projectId: project.id, action: 'update', entityType: 'project', entityLabel: '基準OPEN日', before: project.open_date ?? '', after: openInput })
    onChanged()
  }

  // Setup Office：納品月＝案件の「売上計上月」。案件の概要で直すのと同じ項目
  const byMonth = usesDeliveryMonth(project.business)
  const [monthInput, setMonthInput] = useState(dateToMonthInput(project.sales_month))
  const saveMonth = async () => {
    if (project.recognition_status === '確定' && !window.confirm('この案件は、売上の計上を確定済みです。月を変えると、経理会社に共有した内容とずれます。変えますか？')) return
    const next = monthInputToDate(monthInput)
    setBaseBusy(true)
    const { error: e } = await supabase.from('pjb_projects').update({ sales_month: next }).eq('id', project.id)
    setBaseBusy(false)
    if (e) { alert(`保存できませんでした：${e.message}`); return }
    await logActivity({ projectId: project.id, action: 'update', entityType: 'project', entityLabel: '売上計上月', before: project.sales_month ?? '', after: next ?? '' })
    onChanged()
  }

  // 実際のOPEN日（パッチ040）。入れたら、いつ入れたかを操作ログに残す
  const saveActualOpen = async (date: string) => {
    setBaseBusy(true)
    const { error: e } = await supabase.from('pjb_projects').update({ actual_open_date: date || null }).eq('id', project.id)
    setBaseBusy(false)
    if (e) { alert(`保存できませんでした：${e.message}`); return }
    await logActivity({ projectId: project.id, action: 'update', entityType: 'project', entityLabel: '実際のOPEN日', before: project.actual_open_date ?? '', after: date })
    onChanged()
  }

  const openList = risks.filter(r => !isClosedStatus(r.status))
  const doneList = risks.filter(r => isClosedStatus(r.status))
  const riskLine = (r: Risk) => (
    <button key={r.id} onClick={() => onOpenRisk(r.id)} className="w-full text-left rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2">
      <div className="flex items-start gap-2">
        {r.severity && <span className={`shrink-0 mt-0.5 px-1.5 py-0.5 rounded border text-[11px] font-semibold ${SEV_CLS[r.severity] ?? ''}`}>{r.severity}</span>}
        <span className={`shrink-0 mt-0.5 px-1.5 py-0.5 rounded border text-[11px] ${kindCls(r.kind)}`}>{isPendingKind(r.kind) ? 'ペンディング' : riskKindLabel(r.kind)}</span>
        <span className="flex-1 text-[13px] text-slate-900 leading-snug whitespace-pre-wrap">{r.title}</span>
      </div>
      {r.next_action?.trim() && <div className="mt-1.5 text-[12.5px] text-slate-700 whitespace-pre-wrap leading-snug"><span className="mr-1 text-[11.5px] text-slate-400">次の一手</span>{r.next_action.trim()}</div>}
      <div className="text-[12px] text-slate-400 mt-1">{r.status}{r.owner ? `　担当 ${r.owner}` : ''}{r.due_date ? `　期限 ${r.due_date.slice(5).replace('-', '/')}` : ''}</div>
    </button>
  )

  return (
    <>
    {showSched && (
      <div data-meeting-panel style={{ '--sw': schedW ? `${schedW}px` : undefined } as React.CSSProperties} className="print:hidden fixed top-0 bottom-0 right-0 z-50 w-full sm:w-[var(--sw,min(960px,58vw))] bg-white border-l border-slate-200 shadow-2xl flex flex-col">
        {/* 左の縁：つかんで横に動かすと、幅が変わる（ダブルクリックで元の幅） */}
        <div
          className={`hidden sm:block absolute left-0 top-0 bottom-0 w-2 -ml-1 z-10 cursor-col-resize hover:bg-blue-400/40 ${schedDrag ? 'bg-blue-400/50' : ''}`}
          title="つかんで左右に動かすと、幅を変えられます（ダブルクリックで元の幅）"
          onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setSchedDrag(true) }}
          onPointerMove={e => { if (schedDrag) setSchedW(clampW(window.innerWidth - e.clientX)) }}
          onPointerUp={e => { e.currentTarget.releasePointerCapture(e.pointerId); setSchedDrag(false); try { if (schedW) localStorage.setItem('pjb-meeting-sched-w', String(Math.round(schedW))) } catch { /* 保存できなくても動く */ } }}
          onDoubleClick={() => { setSchedW(null); try { localStorage.removeItem('pjb-meeting-sched-w') } catch { /* 無視 */ } }}
        />
        <div className="shrink-0 border-b border-slate-100 px-4 py-2.5 flex flex-wrap items-center gap-2">
          <button onClick={() => { setSide(null); onChanged() }} title="横の画面で直したことを、一覧にも反映します" className="px-2.5 py-1 rounded-lg border border-slate-200 text-[12.5px] text-slate-600 hover:bg-slate-50">‹ 詳細に戻る</button>
          <div className="flex-1 min-w-0 text-[14px] font-semibold text-slate-900 truncate">{nameOf(project)}</div>
          <div className="flex gap-1">
            {SIDE_TABS.map(t => (
              <button key={t.key} type="button" onClick={() => setSide(t.key)} className={`px-2.5 py-1 rounded-lg border text-[12.5px] whitespace-nowrap ${side === t.key ? 'bg-slate-900 text-white border-slate-900' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>{t.label}</button>
            ))}
          </div>
          <a href={`/pjb/${project.id}${SIDE_TABS.find(t => t.key === side)?.path ?? ''}`} target="_blank" rel="noreferrer" className="px-2.5 py-1 rounded-lg border border-slate-200 text-[12.5px] text-slate-600 hover:bg-slate-50 whitespace-nowrap">新しいタブで開く ↗</a>
          <button onClick={onClose} className="px-2.5 py-1 rounded-lg border border-slate-200 text-[12.5px] text-slate-600 hover:bg-slate-50 whitespace-nowrap">閉じる（Esc）</button>
        </div>
        <iframe key={`${project.id}:${side}`} src={`/pjb/${project.id}${SIDE_TABS.find(t => t.key === side)?.path ?? ''}?embed=1`} title={SIDE_TABS.find(t => t.key === side)?.label} className={`flex-1 w-full border-0 bg-slate-100 ${schedDrag ? 'pointer-events-none' : ''}`} />
      </div>
    )}
    <div data-meeting-panel className={`${showSched ? 'hidden ' : ''}print:hidden fixed top-0 right-0 bottom-0 z-50 w-full sm:w-[480px] bg-white border-l border-slate-200 shadow-2xl overflow-y-auto`}>
      <div className="sticky top-0 z-10 bg-white border-b border-slate-100 px-4 py-3 flex items-start gap-2">
        <div className="flex-1">
          <div className="text-[16px] font-semibold text-slate-900 leading-tight">{nameOf(project)}</div>
          <div className="text-[12px] text-slate-500 mt-0.5">担当 {project.pm_name || '未設定'}　／　{byMonth ? `納品月 ${deliveryText(project.sales_month) || '未設定'}` : `OPEN予定 ${open ? `${open.approx ? '約 ' : ''}${fmtYmdJa(open.date)}` : '未設定'}`}</div>
          <div className="flex gap-3 mt-1 text-[12.5px]">
            {SIDE_TABS.map(t => (
              <button key={t.key} type="button" onClick={() => setSide(t.key)} className="text-blue-600 hover:underline" title={`押すと、${t.label}を横に開きます`}>{t.label} ›</button>
            ))}
          </div>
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

        {byMonth && (
          <section>
            <div className="text-[13px] font-medium text-slate-800 mb-1.5">納品月（売上月）</div>
            <div className="flex flex-wrap items-center gap-2">
              <input type="month" aria-label="納品月" value={monthInput} onChange={e => setMonthInput(e.target.value)} className="w-48 px-2 py-2 rounded-lg border border-slate-300 bg-white text-[13px] text-slate-800" />
              <button onClick={saveMonth} disabled={baseBusy || monthInput === dateToMonthInput(project.sales_month)} className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-[13px] disabled:opacity-40">納品月を保存</button>
            </div>
            <div className="text-[11.5px] text-slate-400 mt-1">案件の「売上計上月」と同じ項目です。変えると、年度の売上分析にも反映されます。</div>
          </section>
        )}

        {phase2 && !byMonth && (
          <section>
            <div className="text-[13px] font-medium text-slate-800 mb-1.5">OPEN日</div>
            <div className="grid grid-cols-2 gap-2 mb-2">
              <label className="text-[12px] text-slate-500">当初OPEN日
                <input type="date" value={baseDate} onChange={e => setBaseDate(e.target.value)} className="mt-1 w-full px-2 py-2 rounded-lg border border-slate-300 bg-white text-[13px] text-slate-800" />
              </label>
              <label className="text-[12px] text-slate-500">最新OPEN見込み
                <input type="date" value={openInput} onChange={e => setOpenInput(e.target.value)} className="mt-1 w-full px-2 py-2 rounded-lg border border-slate-300 bg-white text-[13px] text-slate-800" />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <button onClick={saveOpenDate} disabled={baseBusy || openInput === (project.open_date ?? '')} className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-[13px] disabled:opacity-40">OPEN見込みを保存</button>
              <span className="text-[11.5px] text-slate-400">
                {project.open_date
                  ? '入居前スケジュールの「基準OPEN日」と同じ項目です。空にして保存すると、概算スケジュールのOPEN週に戻ります。'
                  : open ? `いまは概算スケジュールのOPEN週から：約 ${fmtYmdJa(open.date)}。日付を入れると、こちらが優先されます。` : '未設定です。日付を入れてください。'}
              </span>
            </div>
            <input value={baseNote} onChange={e => setBaseNote(e.target.value)} placeholder="メモ（固定した理由・見直した理由など）" className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-[13px]" />
            <div className="flex flex-wrap items-center gap-2 mt-2">
              <button onClick={() => saveBaseline(baseDate)} disabled={baseBusy || baseDate === (project.baseline_open_date ?? '') && baseNote === (project.baseline_open_note ?? '')} className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-[13px] disabled:opacity-40">当初OPEN日を保存</button>
              {open && <button onClick={() => saveBaseline(toYmd(open.date))} disabled={baseBusy} className="px-3 py-1.5 rounded-lg border border-slate-300 text-[13px] text-slate-700 bg-white disabled:opacity-40">いまの見込みを、当初にする</button>}
              <span className="text-[11.5px] text-slate-400">{project.baseline_open_set_at ? `最後に固定・変更：${new Date(project.baseline_open_set_at).toLocaleDateString('ja-JP')}` : ''}</span>
            </div>
            {hist.length > 0 && (
              <details className="mt-2 text-[12px] text-slate-500">
                <summary className="cursor-pointer select-none">当初OPEN日の履歴（{hist.length}件）</summary>
                <ul className="mt-1 space-y-0.5">
                  {hist.map(h => (
                    <li key={h.id} className={h.superseded_at ? 'text-slate-400' : 'text-slate-700'}>
                      {new Date(h.set_at).toLocaleDateString('ja-JP')}　{h.open_date ?? '（空）'}　{h.label}{h.note ? `　${h.note}` : ''}{h.superseded_at ? '' : '　（いま）'}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {'actual_open_date' in project && (
              <label className="block mt-3 text-[12px] text-slate-500">実際のOPEN日（OPENしたら入れる）
                <input type="date" defaultValue={project.actual_open_date ?? ''} onBlur={e => { if (e.target.value !== (project.actual_open_date ?? '')) saveActualOpen(e.target.value) }} className="mt-1 block w-48 px-2 py-2 rounded-lg border border-slate-300 bg-white text-[13px] text-slate-800" />
              </label>
            )}
          </section>
        )}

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
          {phase2 && (
            <textarea value={nextAction} onChange={e => setNextAction(e.target.value)} rows={2} placeholder="ネクストアクション（次にやること・誰が・いつまでに）"
              className="w-full mt-2 px-3 py-2 rounded-lg border border-slate-300 text-[13px] leading-relaxed" />
          )}
          {error && <div className="mt-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-[12.5px] px-3 py-2">{error}</div>}
          <div className="flex justify-end mt-2">
            <button onClick={saveUpdate} disabled={busy || !ready} className="px-4 py-2 text-[13.5px] rounded-lg bg-blue-600 text-white disabled:opacity-40">{busy ? '保存中…' : '更新を保存'}</button>
          </div>
          {last && <div className="text-[11.5px] text-slate-400 mt-1">「変更なし」でも、状態を選んで保存すると、今週の更新になります。リスクやペンディングのネクストを入れて保存した場合も、今週の更新として数えます。</div>}
        </section>

        <section>
          <div className="flex items-center mb-2">
            <div className="text-[13px] font-medium text-slate-800">リスク・ペンディング（{openList.length}件）</div>
            <button onClick={onNewRisk} className="ml-auto px-3 py-1.5 rounded-lg bg-blue-600 text-white text-[12.5px]">追加する</button>
          </div>
          <div className="space-y-2">
            {openList.length === 0 && <div className="text-[12.5px] text-slate-400">開いているものはありません</div>}
            {openList.map(riskLine)}
          </div>
          {doneList.length > 0 && (
            <div className="mt-3">
              <button onClick={() => setShowDone(!showDone)} className="text-[12.5px] text-slate-500 underline">{showDone ? '解決済みを隠す' : `解決済みを表示（${doneList.length}件）`}</button>
              {showDone && <div className="space-y-2 mt-2 opacity-70">{doneList.map(riskLine)}</div>}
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
                {u.next_action && <div className="text-[12.5px] text-slate-600 whitespace-pre-wrap mt-0.5 leading-relaxed">次：{u.next_action}</div>}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
    </>
  )
}
