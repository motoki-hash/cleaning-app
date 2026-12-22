'use client'

import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import Shell from '../components/Shell'
import DeleteProjectModal from '../components/DeleteProjectModal'
import ProjectInfoPanel from '../components/ProjectInfoPanel'
import PjBudgetKpis from '../components/PjBudgetKpis'
import ControlSummary from '../components/ControlSummary'
import { KpiCard, AlertList, StatePill, SectionTitle, InlineNumber } from '../components/ui'
import { supabase } from '@/lib/supabase'
import { periodName, periodLabelOf } from '@/lib/pjb/periods'
import { useProjectData } from '@/lib/pjb/useProjectData'
import { summarizeCategory, summarizeProject, buildAlerts, categorySales, hasBudgetKpi } from '@/lib/pjb/calc'
import type { Project } from '@/lib/pjb/types'
import CostBasisBadge from '../components/CostBasisBadge'
import { billingDue } from '@/lib/pjb/completeness'
import { paySummary, type SalesInvoice } from '@/lib/pjb/recognition'
import { formatYen, formatSignedYen, formatPercent } from '@/lib/pjb/format'

const PURE_CONSTRUCTION = ['解体工事', '内装工事', '追加工事', '分離発注']

export default function DashboardPage() {
  const { id } = useParams<{ id: string }>()
  const { project, categories, orders, additionalWorks, veItems, salesItems, loading, notFound, reload } = useProjectData(id)
  const [showDelete, setShowDelete] = useState(false)

  const summaries = useMemo(
    () => categories.map(c => summarizeCategory(c, orders, additionalWorks, veItems)),
    [categories, orders, additionalWorks, veItems]
  )
  const totals = useMemo(() => project ? summarizeProject(project, categories, summaries, salesItems) : null, [project, categories, summaries, salesItems])
  const alerts = useMemo(
    () => buildAlerts(categories, summaries, orders, additionalWorks, veItems, `/pjb/${id}`),
    [categories, summaries, orders, additionalWorks, veItems, id]
  )

  if (notFound) return <div className="p-8 text-center text-slate-400 text-[14px]">プロジェクトが見つかりません</div>
  if (loading || !project || !totals) {
    return <Shell projectId={id} active="dashboard"><p className="text-center text-[14px] text-slate-400 py-10">読み込み中…</p></Shell>
  }

  const tsubo = project.floor_area_tsubo || 0
  // 純粋な工事費：解体工事・内装工事・追加工事・分離発注（BNS外・BNS両方の同名カテゴリーを合算）
  const pureCost = summaries.filter(s => PURE_CONSTRUCTION.includes(s.category.name)).reduce((t, s) => t + s.landingForecast, 0)
  const bnsExternal = summaries.filter(s => s.category.group_name === 'BNS外予算')
  const bns = summaries.filter(s => s.category.group_name === 'BNS予算')

  return (
    <Shell projectId={id} projectName={project.name} projectStatus={project.status} active="dashboard" onQuickAdded={reload}>
      <ProjectInfoPanel project={project} onChanged={reload} />

      <ControlSummary project={project} budgetGapRate={hasBudgetKpi(project.business) && totals.totalBudget > 0 ? (totals.executionBudget - totals.totalBudget) / totals.totalBudget : null} margin={totals.bnsSell > 0 && totals.costBasis !== 'none' ? totals.grossMargin : null} />

      <RecognitionStrip project={project} id={id} sales={totals.bnsSell} />

      <SectionTitle>予算KPI <span className="text-[12px] font-normal text-slate-400 ml-1">金額はすべて税別</span></SectionTitle>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <PjBudgetKpis project={project} totals={totals} onChanged={reload} />
        <KpiCard label="発注済金額" value={formatYen(totals.orderedAmount)} />
        <KpiCard label="未発注予定" value={formatYen(totals.unorderedPlanned)} />
        <KpiCard
          label="着地見込"
          value={formatYen(totals.landingForecast)}
        />
        <KpiCard label="残予算（PJ総予算−実行費用）" value={totals.totalBudget > 0 ? formatSignedYen(totals.remaining) : '—'} tone={totals.totalBudget <= 0 ? 'default' : totals.remaining < 0 ? 'danger' : 'good'} sub={totals.totalBudget > 0 ? undefined : 'PJ総予算を入力すると出ます'} />
        <KpiCard label="消化率（実行費用÷PJ総予算）" value={totals.totalBudget > 0 ? formatPercent(totals.consumptionRate) : '—'} tone={totals.totalBudget > 0 && totals.consumptionRate > 1 ? 'danger' : 'default'} />
      </div>

      <SectionTitle>
        工事費の坪単価 <span className="text-[12px] font-normal text-slate-400 ml-1">金額はすべて税別（着地見込ベース）</span>
      </SectionTitle>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
          <div className="text-[13px] text-slate-500 mb-1">延床面積（坪）</div>
          <div className="text-[21px] leading-tight font-bold tabular-nums text-slate-900">
            <InlineNumber
              value={tsubo} width="w-28" emphasize
              display={v => (v > 0 ? `${v.toLocaleString('ja-JP')}坪` : '坪数を入力')}
              onCommit={async v => {
                const { error } = await supabase.from('pjb_projects').update({ floor_area_tsubo: Math.max(0, v), updated_at: new Date().toISOString() }).eq('id', id)
                if (error) { alert(`保存に失敗しました：${error.message}（SQLパッチ011を実行していない場合は、先に実行してください）`); return }
                reload()
              }}
            />
          </div>
          <div className="text-[12px] text-slate-500 mt-1">タップして入力します</div>
        </div>
        <KpiCard
          label="坪単価（全コンバージョン費）"
          value={tsubo > 0 ? `${formatYen(Math.round(totals.landingForecast / tsubo))} /坪` : '—'}
          sub={tsubo > 0 ? `着地見込 ${formatYen(totals.landingForecast)} ÷ ${tsubo.toLocaleString('ja-JP')}坪` : '坪数を入れると表示されます'}
        />
        <KpiCard
          label="坪単価（純粋な工事費）"
          value={tsubo > 0 ? `${formatYen(Math.round(pureCost / tsubo))} /坪` : '—'}
          sub={tsubo > 0 ? `${PURE_CONSTRUCTION.join('・')} ${formatYen(pureCost)} ÷ ${tsubo.toLocaleString('ja-JP')}坪` : '解体・内装・追加工事・分離発注の合計'}
        />
      </div>

      <SectionTitle>BNS収益KPI</SectionTitle>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        <KpiCard label="BNS売上" value={formatYen(totals.bnsSell)} />
        <KpiCard label="BNS原価" value={formatYen(totals.bnsCost)} sub={<CostBasisBadge basis={totals.costBasis} />} />
        <KpiCard label="BNS粗利益" value={formatYen(totals.bnsGrossProfit)} tone={totals.bnsGrossProfit < 0 ? 'danger' : 'good'} />
        <KpiCard label="粗利率" value={totals.costBasis === 'none' ? '原価未入力' : formatPercent(totals.grossMargin, 1)} />
        <KpiCard label="目標利益" value={formatYen(totals.targetProfit)} />
        <KpiCard label="目標利益との差額" value={formatSignedYen(totals.profitGap)} tone={totals.profitGap < 0 ? 'danger' : 'good'} />
      </div>

      <SectionTitle>要対応</SectionTitle>
      <AlertList alerts={alerts} />

      <SectionTitle action={<a href={`/pjb/${id}/budget`} className="text-[13px] text-slate-400">すべて見る ›</a>}>
        BNS外予算
      </SectionTitle>
      <div className="grid gap-2 sm:grid-cols-2">
        {bnsExternal.map(s => <CategoryMiniCard key={s.category.id} s={s} />)}
      </div>

      <SectionTitle>BNS予算</SectionTitle>
      <div className="grid gap-2 sm:grid-cols-2">
        {bns.map(s => <BnsMiniCard key={s.category.id} s={s} sales={categorySales(s.category, salesItems)} />)}
      </div>

      <div className="mt-12 mb-4 text-right">
        <button onClick={() => setShowDelete(true)} className="text-[12.5px] text-slate-400 hover:text-rose-600 underline underline-offset-2">
          この案件を削除…
        </button>
      </div>
      {showDelete && <DeleteProjectModal projectId={id} projectName={periodName(project.name, periodLabelOf(project))} onClose={() => setShowDelete(false)} />}
    </Shell>
  )
}

// 計上月・計上状態の一行表示（詳しくは「計上・売上請求」）。確定後に売上が変わっていたら、ここでも知らせる
function RecognitionStrip({ project, id, sales }: { project: Project; id: string; sales: number }) {
  const [invs, setInvs] = useState<SalesInvoice[] | null>(null)
  useEffect(() => {
    supabase.from('pjb_sales_invoices').select('*').eq('project_id', id).then(r => setInvs(r.error ? null : (r.data || []) as SalesInvoice[]))
  }, [id])
  if (project.recognition_status === undefined) return null    // SQLパッチ048の前
  const pay = invs && invs.length > 0 ? paySummary(invs) : null
  const confirmed = project.recognition_status === '確定'
  const drift = confirmed && project.recognized_sales != null ? Math.round(sales - project.recognized_sales) : 0
  const m = project.sales_month ? `${project.sales_month.slice(0, 4)}年${Number(project.sales_month.slice(5, 7))}月` : '未設定'
  return (
    <a href={`/pjb/${id}/recognition`} className={`mb-5 flex flex-wrap items-center gap-x-5 gap-y-1 rounded-xl border px-4 py-2.5 text-[13px] ${drift ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
      <span className="font-semibold text-slate-900">売上の計上</span>
      <span className="text-slate-600">計上月 <b className="text-slate-900">{m}</b></span>
      <span className="text-slate-600">引渡日 {project.handover_date ? <b className="text-slate-900">{project.handover_date}</b> : <b className={billingDue(project.sales_month) ? 'px-1.5 py-px rounded bg-amber-100 text-amber-800 border border-amber-300' : 'text-slate-900'}>{billingDue(project.sales_month) ? '要入力' : '未入力'}</b>}</span>
      <span className={confirmed ? 'text-emerald-700 font-medium' : 'text-slate-600'}>状態：{confirmed ? '確定 ✓' : '予定'}</span>
      {pay && <span className="text-slate-600">請求 <b className="text-slate-900">{formatYen(pay.invoiced)}</b>　入金 <b className="text-emerald-700">{formatYen(pay.received)}</b>　未入金 <b className={pay.unpaid > 0 ? 'text-amber-700' : 'text-slate-900'}>{formatYen(pay.unpaid)}</b>（税込）</span>}
      {pay && pay.overdueCount > 0 && <span className="text-rose-700 font-medium">期日超過 {pay.overdueCount}件</span>}
      {drift !== 0 && <span className="text-rose-700 font-medium">確定後に売上が変わっています（{drift > 0 ? '+' : '−'}{formatYen(Math.abs(drift))}）</span>}
      <span className="ml-auto text-slate-400">計上・売上請求 ›</span>
    </a>
  )
}

function BnsMiniCard({ s, sales }: { s: ReturnType<typeof summarizeCategory>; sales: number }) {
  const cost = s.category.counts_as_cost ? s.landingForecast : 0
  const profit = sales - cost
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <div className="text-[14px] font-medium text-slate-900 mb-2">{s.category.name}</div>
      <div className="grid grid-cols-3 gap-x-3 text-[12.5px] text-slate-500">
        <div>売上 <span className="block text-slate-800 font-medium">{formatYen(sales)}</span></div>
        <div>原価 <span className="block text-slate-800 font-medium">{s.category.counts_as_cost ? formatYen(cost) : '—'}</span></div>
        <div>利益 <span className={`block font-semibold ${profit < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>{formatSignedYen(profit)}</span></div>
      </div>
    </div>
  )
}

function CategoryMiniCard({ s }: { s: ReturnType<typeof summarizeCategory> }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <div className="flex items-center justify-between mb-2">
        <div className="text-[14px] font-medium text-slate-900">{s.category.name}</div>
        <StatePill state={s.state} />
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12.5px] text-slate-500">
        <div>予算 <span className="text-slate-800 font-medium">{formatYen(s.effectiveBudget)}</span></div>
        <div>発注済 <span className="text-slate-800 font-medium">{formatYen(s.orderedAmount)}</span></div>
        <div>追加予定 <span className="text-slate-800 font-medium">{formatYen(s.unorderedPlanned + s.additionalCost)}</span></div>
        <div>着地見込 <span className="text-slate-800 font-medium">{formatYen(s.landingForecast)}</span></div>
      </div>
      <div className={`text-[13.5px] font-semibold mt-1.5 ${s.variance < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
        残予算 {formatSignedYen(s.variance)}
      </div>
    </div>
  )
}
