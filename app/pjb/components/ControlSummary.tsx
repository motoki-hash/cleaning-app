'use client'

import Link from 'next/link'
import type { Project } from '@/lib/pjb/types'
import { parseYmd } from '@/lib/pjb/schedule'
import { usesDeliveryMonth } from '@/lib/pjb/constants'
import { useProjectControl } from '@/lib/pjb/useProjectControl'
import { alertsOf, primaryAlerts, unknownAlerts } from '@/lib/pjb/alerts'
import { isClosedStatus, isPendingKind, riskIsMajor, riskIsOverdue, riskNeedsDecision, severityRank, fmtYmdJa, ageLabel, daysUntil } from '@/lib/pjb/meeting'
import { SEV_CLS, kindCls, todayYmd } from '../meeting/shared'

// 案件ページの上に出す「全体会議での状況」。全体会議で登録したリスク・決定・OPENの差異を、この案件の側からも見えるようにする。
// 入力は全体会議（または「リスク・決定」画面）で行い、ここは表示と移動だけ。判断できないものは「未設定」「判定不可」と出し、正常とは出さない。
export default function ControlSummary({ project, budgetGapRate, margin }: { project: Project; budgetGapRate: number | null; margin: number | null }) {
  const c = useProjectControl(project)
  if (c.loading) return null
  const today = todayYmd()
  const open = c.risks.filter(r => !isClosedStatus(r.status))
    .sort((a, b) => severityRank(a.severity ?? '') - severityRank(b.severity ?? '') || (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'))
  const major = open.filter(riskIsMajor).length
  const overdue = open.filter(r => riskIsOverdue(r, today)).length
  const decision = open.filter(riskNeedsDecision).length
  const decOpen = c.decisions.filter(d => !d.done)
  const decOver = decOpen.filter(d => d.due_date && d.due_date < today).length
  const days = c.open ? daysUntil(c.open.date) : null
  const base = `/pjb/${project.id}`
  // 自動検知（全体会議と同じ判定）。判定できない項目は「判定不可」であり、正常ではない
  const now = new Date()
  const lastAt = [c.last?.created_at, ...c.risks.map(x => x.last_progress_at ?? x.created_at), ...c.decisions.map(d => d.created_at)].filter((x): x is string => !!x).sort().slice(-1)[0] ?? null
  const res = alertsOf({
    today: new Date(now.getFullYear(), now.getMonth(), now.getDate()), status: project.status, phaseIdx: c.auto ? ['企画・設計', '見積・契約', '工事', '検査・OPEN準備', 'OPEN済・是正'].indexOf(c.auto.phase) : -1,
    openDate: c.open?.date ?? null, baselineOpen: c.baseline, actualOpen: project.actual_open_date ? parseYmd(project.actual_open_date) : null,
    delivery: usesDeliveryMonth(project.business) ? { month: project.sales_month ?? null } : null,
    schedCount: c.schedCount, hasFinal: c.hasFinal, gantt: c.gantt, budgetGapRate, margin, orders: c.orders, openRisks: open, decisions: c.decisions,
    lastActivityAt: lastAt, pmNames: c.pmNames, pmNameField: project.pm_name ?? null,
  })
  const alerts = primaryAlerts(res)
  const unknowns = unknownAlerts(res)

  const cell = 'rounded-xl border border-slate-200 bg-white px-4 py-3'
  const lab = 'text-[12px] text-slate-500 mb-1'
  const unk = <span className="text-slate-400">未設定</span>

  return (
    <section className="mt-4">
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-[15px] font-semibold text-slate-900">全体会議での状況</h2>
        <div className="flex gap-3 text-[13px]">
          <Link href={`${base}/risks`} className="text-blue-600 hover:underline">リスク・決定を開く ›</Link>
          <Link href="/pjb/meeting" className="text-slate-400 hover:underline">全体会議 ›</Link>
        </div>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className={cell}>
          <div className={lab}>フェーズ</div>
          <div className="text-[15px] font-semibold text-slate-900">{c.auto ? c.auto.phase : c.last?.phase || <span className="text-slate-400 font-normal">判定不可</span>}</div>
          <div className="text-[11.5px] text-slate-400 mt-0.5">
            {c.auto ? `${c.auto.scheduleName}${c.auto.viaOnly ? '（版が1つのため）' : '（確定版）'}から自動` : c.multiNoFinal ? '確定版が未設定のため、自動では決められません' : 'スケジュールが無いため'}
          </div>
        </div>
        <div className={cell}>
          <div className={lab}>OPEN</div>
          <div className="text-[13px] text-slate-700 tabular-nums">当初　{c.baseline ? fmtYmdJa(c.baseline) : unk}</div>
          <div className="text-[13px] text-slate-700 tabular-nums">最新　{c.open ? `${c.open.approx ? '約' : ''}${fmtYmdJa(c.open.date)}` : unk}</div>
          {project.actual_open_date && <div className="text-[13px] text-slate-700 tabular-nums">実際　{fmtYmdJa(parseYmd(project.actual_open_date))}</div>}
          <div className="text-[12.5px] mt-0.5">
            {c.diff === null ? <span className="text-slate-400">差異　判定不可</span>
              : c.diff > 0 ? <span className="text-rose-600 font-medium">差異　+{c.diff}日（遅れ）</span>
              : c.diff < 0 ? <span className="text-slate-500">差異　−{-c.diff}日（前倒し）</span> : <span className="text-slate-500">差異　±0</span>}
            {days !== null && <span className="text-slate-400 ml-2">{days < 0 ? `${-days}日経過` : days === 0 ? '本日' : `あと${days}日`}</span>}
          </div>
        </div>
        <div className={cell}>
          <div className={lab}>リスク（未解決）</div>
          <div className="text-[15px] font-semibold text-slate-900 tabular-nums">{open.length}件</div>
          <div className="text-[12.5px] mt-0.5 flex flex-wrap gap-x-3">
            <span className={major ? 'text-rose-600 font-medium' : 'text-slate-400'}>重大 {major}</span>
            <span className={overdue ? 'text-rose-600 font-medium' : 'text-slate-400'}>期限超過 {overdue}</span>
            <span className={decision ? 'text-amber-700 font-medium' : 'text-slate-400'}>判断待ち {decision}</span>
          </div>
        </div>
        <div className={cell}>
          <div className={lab}>会議の決定事項（未完了）</div>
          <div className="text-[15px] font-semibold text-slate-900 tabular-nums">{decOpen.length}件</div>
          <div className={`text-[12.5px] mt-0.5 ${decOver ? 'text-rose-600 font-medium' : 'text-slate-400'}`}>期限超過 {decOver}</div>
        </div>
      </div>

      <div className="mt-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5">
        <div className="flex items-center gap-3 text-[13px]">
          <span className="font-semibold text-slate-900">自動検知</span>
          <span className="text-slate-400 text-[12px]">データから見つけた異常（保存されません）</span>
          {unknowns.length > 0 && <span className="ml-auto text-[12px] text-slate-400" title={unknowns.map(u => `${u.label}：${u.detail}`).join('\n')}>判定不可 {unknowns.length}項目</span>}
        </div>
        {alerts.length === 0 ? <div className="text-[12.5px] text-slate-400 mt-1">検知された異常はありません（判定不可の項目は、正常ではなく「判定できない」です）</div> : (
          <div className="mt-1 space-y-1">
            {alerts.map(a => (
              <div key={a.key} className={`flex items-center gap-3 border-l-4 pl-3 text-[13px] ${a.level === 'high' ? 'border-l-rose-500' : 'border-l-amber-400'}`}>
                <span className="w-36 shrink-0 text-slate-800">{a.label}</span>
                <span className="text-[12.5px] text-slate-500">{a.detail}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {(open.length > 0 || c.last) && (
        <div className="mt-2 rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
          {open.slice(0, 3).map(r => (
            <Link key={r.id} href={`${base}/risks`} className="flex items-start gap-2 px-4 py-2 hover:bg-slate-50">
              {r.severity ? <span className={`shrink-0 mt-0.5 px-1.5 py-0.5 rounded border text-[11px] font-semibold ${SEV_CLS[r.severity] ?? ''}`}>{r.severity}</span>
                : <span className={`shrink-0 mt-0.5 px-1.5 py-0.5 rounded border text-[11px] ${SEV_CLS['']}`}>未評価</span>}
              <span className={`shrink-0 mt-0.5 px-1.5 py-0.5 rounded border text-[11px] ${kindCls(r.kind)}`}>{isPendingKind(r.kind) ? 'ペンディング' : r.kind}</span>
              <span className="flex-1 text-[13px] text-slate-900 leading-snug truncate">{r.title}</span>
              <span className="shrink-0 text-[12px] text-slate-400">{r.status}{r.due_date ? `　期限 ${r.due_date.slice(5).replace('-', '/')}` : ''}</span>
            </Link>
          ))}
          {open.length > 3 && <div className="px-4 py-1.5 text-[12px] text-slate-400">ほか {open.length - 3}件</div>}
          {c.last && (
            <div className="px-4 py-2 text-[13px] text-slate-700 leading-snug">
              <span className="text-slate-400 text-[12px] mr-2">最新の更新（{ageLabel(c.last.created_at)}）</span>
              {c.last.body || '（本文なし）'}
              {c.last.next_action && <div className="text-[12.5px] text-slate-500 mt-0.5">次の対応：{c.last.next_action}</div>}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
