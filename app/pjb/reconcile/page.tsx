'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import TopShell from '../components/TopShell'
import { supabase } from '@/lib/supabase'
import { fetchAll } from '@/lib/pjb/fetchAll'
import { useProjectCards } from '@/lib/pjb/useProjectCards'
import { paySummary, type SalesInvoice } from '@/lib/pjb/recognition'
import { reconState, RECON_LABEL, RECON_CLS, RECON_ORDER, type ReconState } from '@/lib/pjb/reconcile'
import { formatYen, formatSignedYen } from '@/lib/pjb/format'
import { periodLabelOf, displayNameOf } from '@/lib/pjb/periods'

// 全案件の、売上と請求書の突合（BNS売上 と 請求済み・税抜）。確認が必要な案件が、上に並ぶ。
const monthText = (d: string | null | undefined) => (d ? `${d.slice(0, 4)}年${Number(d.slice(5, 7))}月` : '未設定')

export default function ReconcilePage() {
  const { cards, loading } = useProjectCards(true)
  const [invoices, setInvoices] = useState<SalesInvoice[] | null>(null)
  const [state, setState] = useState<'all' | ReconState>('all')
  const [month, setMonth] = useState('')
  const [q, setQ] = useState('')
  const [showNotStarted, setShowNotStarted] = useState(false)

  useEffect(() => {
    fetchAll(() => supabase.from('pjb_sales_invoices').select('*')).then(r => setInvoices(r.error ? [] : ((r.data || []) as SalesInvoice[])))
  }, [])

  const rows = useMemo(() => {
    if (!invoices) return []
    return cards.filter(c => showNotStarted || c.project.status !== '未着手').map(c => {
      const inv = invoices.filter(i => i.project_id === c.project.id)
      const invoiced = inv.reduce((t, i) => t + (Number(i.amount_excl) || 0), 0)
      const pay = paySummary(inv)
      return { c, sales: c.bnsSell, invoiced, unbilled: Math.round(c.bnsSell - invoiced), received: pay.received, overdue: pay.overdueCount, overdueAmount: pay.overdueAmount, count: inv.length, st: reconState(c.bnsSell, invoiced) }
    })
  }, [cards, invoices, showNotStarted])

  const months = useMemo(() => Array.from(new Set(rows.map(r => r.c.project.sales_month || ''))).sort(), [rows])
  const shown = useMemo(() => rows
    .filter(r => (state === 'all' || r.st === state) && (!month || (r.c.project.sales_month || '') === month) && (!q || [r.c.project.name, r.c.project.hotel_name, r.c.project.property_name].some(x => (x ?? '').includes(q))))
    .sort((a, b) => (b.overdue > 0 ? 1 : 0) - (a.overdue > 0 ? 1 : 0) || RECON_ORDER[a.st] - RECON_ORDER[b.st] || Math.abs(b.unbilled) - Math.abs(a.unbilled)), [rows, state, month, q])

  const counts = useMemo(() => {
    const m: Record<ReconState, number> = { over: 0, none: 0, partial: 0, done: 0, nosales: 0 }
    for (const r of rows) m[r.st]++
    return m
  }, [rows])
  const tot = shown.reduce((t, r) => ({ sales: t.sales + r.sales, invoiced: t.invoiced + r.invoiced, received: t.received + r.received }), { sales: 0, invoiced: 0, received: 0 })

  return (
    <TopShell active="reconcile">
      <div className="max-w-6xl mx-auto px-4 py-5 pb-24">
        <h1 className="text-[20px] font-semibold text-slate-900 mb-1">請求の突合</h1>
        <p className="text-[13px] text-slate-500 mb-4 max-w-3xl">BNS売上と、請求書（売上請求）の合計を、案件ごとに比べます（税抜。入金済みだけ税込）。確認が必要な案件が、上に並びます。請求書は、マネーフォワードから取り込んだものも入ります。</p>

        <div className="flex flex-wrap gap-1.5 mb-3">
          <button onClick={() => setState('all')} className={`px-3 py-1 rounded-full border text-[12.5px] ${state === 'all' ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-600 border-slate-300'}`}>すべて {rows.length}</button>
          {(['over', 'none', 'partial', 'done', 'nosales'] as ReconState[]).map(s => (
            <button key={s} onClick={() => setState(state === s ? 'all' : s)} className={`px-3 py-1 rounded-full border text-[12.5px] ${state === s ? 'bg-slate-800 text-white border-slate-800' : `${RECON_CLS[s]}`}`}>{RECON_LABEL[s]} {counts[s]}</button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 mb-3 text-[13px]">
          <select value={month} onChange={e => setMonth(e.target.value)} className="px-2 py-1.5 rounded-md border border-slate-300 bg-white">
            <option value="">計上月：すべて</option>
            {months.map(m => <option key={m} value={m}>{monthText(m || null)}</option>)}
          </select>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="案件名で絞り込む" className="px-2 py-1.5 rounded-md border border-slate-300 w-52" />
          <label className="flex items-center gap-1.5 text-slate-600"><input type="checkbox" checked={showNotStarted} onChange={e => setShowNotStarted(e.target.checked)} />未着手の案件も出す</label>
        </div>

        {loading || invoices === null ? <p className="text-[13px] text-slate-400">読み込み中…</p> : (
          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="min-w-full text-[13px]">
              <thead><tr className="text-slate-500 text-[12px] bg-slate-50">
                {['案件', '計上月', 'BNS売上', '請求済み', '未請求', '入金済み（税込）', '期日超過', '状態'].map((h, i) => <th key={h} className={`font-medium px-3 py-2 whitespace-nowrap ${i >= 2 && i <= 6 ? 'text-right' : 'text-left'}`}>{h}</th>)}
              </tr></thead>
              <tbody>
                <tr className="border-t border-slate-100 bg-slate-50/60 font-medium">
                  <td className="px-3 py-2" colSpan={2}>合計（表示中の {shown.length}件）</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatYen(tot.sales)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatYen(tot.invoiced)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatSignedYen(Math.round(tot.sales - tot.invoiced))}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatYen(tot.received)}</td>
                  <td colSpan={2} />
                </tr>
                {shown.map(r => (
                  <tr key={r.c.project.id} className="border-t border-slate-100 hover:bg-slate-50">
                    <td className="px-3 py-2"><Link href={`/pjb/${r.c.project.id}/recognition`} className="text-blue-600 hover:underline">{displayNameOf(r.c.project)}{periodLabelOf(r.c.project) ? ` ${periodLabelOf(r.c.project)}` : ''}</Link></td>
                    <td className="px-3 py-2 whitespace-nowrap text-slate-600">{monthText(r.c.project.sales_month)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatYen(r.sales)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatYen(r.invoiced)}{r.count > 0 && <span className="text-[11px] text-slate-400 ml-1">{r.count}通</span>}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${r.st === 'over' ? 'text-rose-600' : r.unbilled > 10 ? 'text-amber-700' : ''}`}>{formatSignedYen(r.unbilled)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatYen(r.received)}</td>
                    <td className={`px-3 py-2 text-right tabular-nums ${r.overdue > 0 ? 'text-rose-600 font-medium' : 'text-slate-300'}`}>{r.overdue > 0 ? `${r.overdue}件 ${formatYen(r.overdueAmount)}` : '—'}</td>
                    <td className="px-3 py-2"><span className={`text-[12px] px-2.5 py-0.5 rounded-full border whitespace-nowrap ${RECON_CLS[r.st]}`}>{RECON_LABEL[r.st]}</span></td>
                  </tr>
                ))}
                {shown.length === 0 && <tr><td colSpan={8} className="px-3 py-8 text-center text-slate-400">該当する案件は、ありません</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-[12px] text-slate-400 max-w-3xl">「請求しすぎ」は、請求済みが売上より10円を超えて多いとき。「請求完了」は、差が10円以内（税の端数）のときです。マネーフォワードの請求書が案件に割り当てられるまでは、「請求なし」「請求の途中」が多く出ます。</p>
      </div>
    </TopShell>
  )
}
