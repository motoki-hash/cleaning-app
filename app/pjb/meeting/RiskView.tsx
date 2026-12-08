'use client'

import { useMemo, useState } from 'react'
import { SEVERITIES, RISK_KINDS, RISK_STATUSES, RISK_CATEGORIES, STALE_DAYS, isClosedStatus, isPendingKind, riskKindLabel, severityRank, type Risk } from '@/lib/pjb/meeting'
import type { Project } from '@/lib/pjb/types'
import type { AlertResult } from '@/lib/pjb/alerts'
import { nameOf, SEV_CLS, kindCls, todayYmd, daysSince } from './shared'

type SortKey = 'severity' | 'due' | 'stale' | 'new'
const SORTS: Array<[SortKey, string]> = [['severity', '重要度が高い順'], ['due', '期限が近い順'], ['stale', '進展が古い順'], ['new', '登録が新しい順']]
type Quick = '' | 'major' | 'overdue' | 'decision' | 'stale' | 'unrated' | 'open'

// 案件の絞り込み（事業・担当）は、全体会議の上のバーで共通。ここでは、リスクそのものの絞り込みと並び替え
export type AutoItem = { project: Project; alert: AlertResult }
export default function RiskView({ projects, risks, cols, onOpenRisk, onNew, autos, unknownCount, onPromote }: {
  projects: Project[]; risks: Risk[]; cols: boolean; onOpenRisk: (id: string) => void; onNew: () => void
  autos?: AutoItem[]; unknownCount?: number; onPromote?: (a: AutoItem) => void   // 自動検知（保存されない）。「リスクにする」で、登録リスクにできる
}) {
  const [showAuto, setShowAuto] = useState(true)
  const [quick, setQuick] = useState<Quick>('')
  const [severity, setSeverity] = useState('all')
  const [kind, setKind] = useState('all')
  const [category, setCategory] = useState('all')
  const [owner, setOwner] = useState('all')
  const [status, setStatus] = useState<'open' | 'all' | 'closed'>('open')
  const [sortBy, setSortBy] = useState<SortKey>('severity')
  const today = todayYmd()
  const byId = useMemo(() => new Map(projects.map(p => [p.id, p])), [projects])

  const isOverdue = (r: Risk) => !isClosedStatus(r.status) && !!r.due_date && r.due_date < today
  const isDecision = (r: Risk) => !isClosedStatus(r.status) && (!!r.decision_needed?.trim() || r.status === '判断待ち')
  const staleDays = (r: Risk) => daysSince(r.last_progress_at ?? r.created_at)
  const isStale = (r: Risk) => !isClosedStatus(r.status) && (staleDays(r) ?? 0) >= STALE_DAYS
  const isMajor = (r: Risk) => !isClosedStatus(r.status) && (r.severity === 'S' || r.severity === 'A')

  const inScope = useMemo(() => risks.filter(r => byId.has(r.project_id)), [risks, byId])   // 上のバーで絞られた案件のリスクだけ
  const owners = useMemo(() => Array.from(new Set(inScope.map(r => r.owner).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'ja')), [inScope])
  const openAll = inScope.filter(r => !isClosedStatus(r.status))
  const counts = {
    open: openAll.length,
    major: openAll.filter(isMajor).length,
    overdue: openAll.filter(isOverdue).length,
    decision: openAll.filter(isDecision).length,
    stale: openAll.filter(isStale).length,
    unrated: openAll.filter(r => !r.severity).length,
  }

  const rows = useMemo(() => {
    const list = inScope.filter(r => {
      const closed = isClosedStatus(r.status)
      if (status === 'open' && closed) return false
      if (status === 'closed' && !closed) return false
      if (severity !== 'all' && (severity === '' ? !!r.severity : r.severity !== severity)) return false
      if (kind !== 'all' && r.kind !== kind) return false
      if (category !== 'all' && (r.category ?? '') !== category) return false
      if (owner !== 'all' && r.owner !== owner) return false
      if (quick === 'major' && !isMajor(r)) return false
      if (quick === 'overdue' && !isOverdue(r)) return false
      if (quick === 'decision' && !isDecision(r)) return false
      if (quick === 'stale' && !isStale(r)) return false
      if (quick === 'unrated' && (closed || !!r.severity)) return false
      return true
    })
    const due = (r: Risk) => r.due_date ?? '9999-99-99'
    const prog = (r: Risk) => r.last_progress_at ?? r.created_at
    return list.sort((a, b) => {
      const ca = isClosedStatus(a.status) ? 1 : 0, cb = isClosedStatus(b.status) ? 1 : 0
      if (ca !== cb) return ca - cb   // 解決済みは、いつも下
      const sev = severityRank(a.severity ?? '') - severityRank(b.severity ?? '')
      if (sortBy === 'due') return due(a).localeCompare(due(b)) || sev
      if (sortBy === 'stale') return prog(a).localeCompare(prog(b)) || sev
      if (sortBy === 'new') return b.created_at.localeCompare(a.created_at)
      return sev || due(a).localeCompare(due(b)) || prog(a).localeCompare(prog(b))
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inScope, status, severity, kind, category, owner, quick, sortBy, today])

  const sel = (on: boolean) => `px-3 py-1.5 rounded-lg border text-[13px] ${on ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-300 bg-white'}`
  const qchip = (q: Quick, label: string, n: number, tone: 'bad' | 'warn' | 'plain') => (
    <button key={q} onClick={() => setQuick(quick === q ? '' : q)}
      className={`px-3 py-1.5 rounded-full border text-[13px] whitespace-nowrap ${quick === q ? 'bg-slate-900 text-white border-slate-900' : 'bg-white border-slate-300 hover:bg-slate-50'}`}>
      <span className={quick === q ? '' : 'text-slate-600'}>{label}</span>
      <span className={`ml-1.5 font-semibold tabular-nums ${quick === q ? '' : n > 0 && tone === 'bad' ? 'text-rose-600' : n > 0 && tone === 'warn' ? 'text-amber-600' : 'text-slate-900'}`}>{n}</span>
    </button>
  )

  return (
    <div>
      {!cols && (
        <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 text-amber-900 text-[13px] px-3 py-2.5 leading-relaxed">
          重要度・現状・対応方針・対応履歴を使うには、Supabase の SQL Editor で <b>supabase-pj-budget-patch-037.sql</b> を実行してください（実行したら、このページを再読み込みします）。実行するまでは、これまでの項目だけで動きます。
        </div>
      )}

      {autos && (
        <div className="mb-4 rounded-xl border border-slate-200 bg-white">
          <button onClick={() => setShowAuto(v => !v)} className="w-full flex items-center gap-3 px-4 py-2.5 text-left">
            <span className="text-[14px] font-semibold text-slate-900">自動検知</span>
            <span className="text-[12.5px] text-slate-500">データから見つけた異常（人が登録したリスクではなく、保存もされません）</span>
            <span className="ml-auto text-[13px] tabular-nums text-rose-600 font-semibold">{autos.length}件</span>
            {!!unknownCount && <span className="text-[12px] text-slate-400">判定不可 {unknownCount}項目</span>}
            <span className="text-slate-400">{showAuto ? '▾' : '▸'}</span>
          </button>
          {showAuto && (autos.length === 0 ? <div className="px-4 pb-3 text-[12.5px] text-slate-400">検知された異常はありません（判定できない項目は「判定不可」であり、正常ではありません）。</div> : (
            <div className="divide-y divide-slate-100 border-t border-slate-100 max-h-72 overflow-y-auto">
              {autos.map(a => (
                <div key={`${a.project.id}-${a.alert.key}`} className={`flex items-center gap-3 px-4 py-2 border-l-4 ${a.alert.level === 'high' ? 'border-l-rose-500' : 'border-l-amber-400'}`}>
                  <a href={`/pjb/${a.project.id}`} className="w-52 shrink-0 truncate text-[13px] font-medium text-slate-900 hover:text-blue-600 hover:underline">{nameOf(a.project)}</a>
                  <span className="w-36 shrink-0 text-[13px] text-slate-800">{a.alert.label}</span>
                  <span className="flex-1 min-w-0 truncate text-[12.5px] text-slate-500" title={a.alert.detail}>{a.alert.detail}</span>
                  {onPromote && <button onClick={() => onPromote(a)} className="shrink-0 px-2.5 py-1 rounded-lg border border-slate-300 text-[12.5px] text-slate-700 hover:bg-slate-50">リスクにする</button>}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 mb-3">
        {qchip('open', '開いている', counts.open, 'plain')}
        {cols && qchip('major', '重大（S・A）', counts.major, 'bad')}
        {qchip('overdue', '期限超過', counts.overdue, 'bad')}
        {cols && qchip('decision', '判断待ち', counts.decision, 'warn')}
        {cols && qchip('stale', `${STALE_DAYS}日以上進展なし`, counts.stale, 'warn')}
        {cols && qchip('unrated', '重要度が未評価', counts.unrated, 'warn')}
        <button onClick={onNew} className="ml-auto px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-[13px]">リスク・ペンディングを追加</button>
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-3">
        {cols && (
          <select value={severity} onChange={e => setSeverity(e.target.value)} className={sel(severity !== 'all')}>
            <option value="all">重要度：すべて</option>
            {SEVERITIES.map(s => <option key={s} value={s}>{s}</option>)}
            <option value="">未評価</option>
          </select>
        )}
        <select value={kind} onChange={e => setKind(e.target.value)} className={sel(kind !== 'all')}>
          <option value="all">区分：すべて</option>
          {RISK_KINDS.map(k => <option key={k} value={k}>{k}</option>)}
          <option value="リスク">リスク（区分未選択）</option>
        </select>
        {cols && (
          <select value={category} onChange={e => setCategory(e.target.value)} className={sel(category !== 'all')}>
            <option value="all">分類：すべて</option>
            {RISK_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
            <option value="">未選択</option>
          </select>
        )}
        <select value={owner} onChange={e => setOwner(e.target.value)} className={sel(owner !== 'all')}>
          <option value="all">責任者：すべて</option>
          {owners.map(o => <option key={o} value={o}>{o}</option>)}
        </select>
        <select value={status} onChange={e => setStatus(e.target.value as 'open' | 'all' | 'closed')} className={sel(status !== 'open')}>
          <option value="open">開いているもの</option>
          <option value="all">解決済みも含む</option>
          <option value="closed">解決・クローズのみ</option>
        </select>
        <select value={sortBy} onChange={e => setSortBy(e.target.value as SortKey)} className={sel(sortBy !== 'severity')}>
          {SORTS.map(([v, l]) => <option key={v} value={v}>並び順：{l}</option>)}
        </select>
        <span className="text-[12.5px] text-slate-500 ml-1">{rows.length}件</span>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-[13px] min-w-[980px]">
          <thead>
            <tr className="text-left text-slate-500 bg-slate-50 border-b border-slate-200">
              <th className="pl-3 pr-2 py-2.5 font-medium w-14">重要度</th>
              <th className="px-3 py-2.5 font-medium w-[200px]">案件</th>
              <th className="px-3 py-2.5 font-medium">タイトル</th>
              <th className="px-3 py-2.5 font-medium w-[104px]">区分</th>
              <th className="px-3 py-2.5 font-medium w-24">責任者</th>
              <th className="px-3 py-2.5 font-medium w-24">期限</th>
              <th className="px-3 py-2.5 font-medium w-24">ステータス</th>
              <th className="px-3 py-2.5 font-medium w-[120px]">フラグ</th>
              <th className="px-3 py-2.5 font-medium w-20 text-right">進展</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={9} className="text-center text-slate-400 py-10">該当するものはありません</td></tr>}
            {rows.map(r => {
              const p = byId.get(r.project_id)
              const closed = isClosedStatus(r.status)
              const od = isOverdue(r)
              const sd = staleDays(r)
              return (
                <tr key={r.id} onClick={() => onOpenRisk(r.id)} className={`border-b border-slate-100 cursor-pointer hover:bg-slate-50 ${closed ? 'text-slate-400' : ''}`}>
                  <td className="pl-3 pr-2 py-2.5">
                    <span className={`inline-block min-w-[26px] text-center px-1.5 py-0.5 rounded border text-[12px] font-semibold ${closed ? 'bg-slate-50 text-slate-400 border-slate-200' : SEV_CLS[r.severity ?? ''] ?? SEV_CLS['']}`}>{r.severity || '–'}</span>
                  </td>
                  <td className="px-3 py-2.5"><div className="truncate max-w-[200px] text-slate-800" title={p ? nameOf(p) : ''}>{p ? nameOf(p) : ''}</div></td>
                  <td className="px-3 py-2.5"><div className={`truncate max-w-[460px] ${closed ? '' : 'text-slate-900'}`} title={r.title}>{r.title}</div></td>
                  <td className="px-3 py-2.5"><span className={`inline-block px-1.5 py-0.5 rounded border text-[11.5px] whitespace-nowrap ${closed ? 'bg-slate-50 text-slate-400 border-slate-200' : kindCls(r.kind)}`}>{isPendingKind(r.kind) ? 'ペンディング' : r.kind === 'リスク' ? 'リスク' : riskKindLabel(r.kind)}</span></td>
                  <td className="px-3 py-2.5 text-slate-700">{r.owner}</td>
                  <td className={`px-3 py-2.5 tabular-nums ${od ? 'text-rose-600 font-medium' : 'text-slate-600'}`}>{r.due_date ? r.due_date.slice(5).replace('-', '/') : ''}{od && <span className="ml-1 text-[11px]">超過</span>}</td>
                  <td className="px-3 py-2.5 text-slate-700">{r.status}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {isDecision(r) && <span className="px-1.5 py-0.5 rounded border text-[11px] bg-violet-50 text-violet-700 border-violet-200">判断待ち</span>}
                      {!closed && r.affects_open && <span className="px-1.5 py-0.5 rounded border text-[11px] bg-rose-50 text-rose-700 border-rose-200">開業影響</span>}
                    </div>
                  </td>
                  <td className={`px-3 py-2.5 text-right tabular-nums ${!closed && (sd ?? 0) >= STALE_DAYS ? 'text-amber-700 font-medium' : 'text-slate-500'}`}>{closed ? '' : sd == null ? '' : sd <= 0 ? '今日' : `${sd}日前`}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-[12px] text-slate-400 mt-2 leading-relaxed">
        行を押すと、最新の状況と対応履歴が開きます。重要度：S＝開業・予算に重大／A＝重大化のおそれ／B＝通常／C＝軽微。「進展」は、最後に履歴を足した日・内容を変えた日からの日数です（{STALE_DAYS}日以上で橙）。解決済みは、いちばん下に並びます。
      </p>
    </div>
  )
}
