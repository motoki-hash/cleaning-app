'use client'

import { periodName, displayPeriodName } from '@/lib/pjb/periods'
import { useCallback, useEffect, useMemo, useState } from 'react'
import TopShell from '../components/TopShell'
import { InlineAmount, SectionTitle } from '../components/ui'
import { supabase } from '@/lib/supabase'
import { useProjectCards } from '@/lib/pjb/useProjectCards'
import { BUSINESSES, UNCLASSIFIED } from '@/lib/pjb/constants'
import { formatYen, formatPercent } from '@/lib/pjb/format'
import { parseTable, extractPlans, type ImportResult } from '@/lib/pjb/planImport'
import { FY_MONTH_LABELS, fiscalYearOf, fiscalMonthIndex, currentFiscal } from '@/lib/pjb/fiscal'

type Plan = { fiscal_year: number; business: string; month: number; sales: number; cost: number; updated_at?: string }

const sum = (a: number[]) => a.reduce((s, x) => s + x, 0)
const cumulative = (a: number[]) => a.reduce<number[]>((acc, x) => [...acc, (acc[acc.length - 1] || 0) + x], [])
const k = (v: number) => Math.round(v / 1000).toLocaleString('ja-JP')
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1)

// 年度ごとの計画を覚えておき、ページを切り替えたときすぐ表示する
const plansCache = new Map<number, Plan[]>()

export default function FyPage() {
  const now = currentFiscal()
  const [fy, setFy] = useState(now.year)
  const { cards, loading } = useProjectCards(true)
  const [plans, setPlans] = useState<Plan[]>(plansCache.get(now.year) ?? [])
  const [planError, setPlanError] = useState(false)
  const [showImport, setShowImport] = useState(false)

  const loadPlans = useCallback(async () => {
    const { data, error } = await supabase.from('pjb_fy_plans').select('*').eq('fiscal_year', fy)
    if (error) { setPlanError(true); setPlans([]); return }
    setPlanError(false)
    plansCache.set(fy, (data || []) as Plan[])
    setPlans((data || []) as Plan[])
  }, [fy])
  useEffect(() => { loadPlans() }, [loadPlans])

  const planOf = (b: string, m: number) => plans.find(p => p.business === b && p.month === m)
  const savePlan = async (b: string, m: number, field: 'sales' | 'cost', v: number) => {
    const cur = planOf(b, m)
    const row = { fiscal_year: fy, business: b, month: m, sales: cur?.sales || 0, cost: cur?.cost || 0, [field]: v, updated_at: new Date().toISOString() }
    setPlans(prev => [...prev.filter(p => !(p.business === b && p.month === m)), row as Plan])
    const { error } = await supabase.from('pjb_fy_plans').upsert(row, { onConflict: 'fiscal_year,business,month' })
    if (error) { alert('計画を保存できませんでした。SQLパッチ018が実行されているか確認してください。'); loadPlans() }
  }

  // シートから読み込んだ計画を保存する（その年度の3事業×12か月を上書き）
  const applyImport = async (year: number, imported: ImportResult['plans']) => {
    const now = new Date().toISOString()
    const rows = imported.map(p => ({ fiscal_year: year, ...p, updated_at: now }))
    const { error } = await supabase.from('pjb_fy_plans').upsert(rows, { onConflict: 'fiscal_year,business,month' })
    if (error) { alert(`計画を保存できませんでした：${error.message}（SQLパッチ018が実行されているか確認してください）`); return false }
    setShowImport(false)
    if (year !== fy) setFy(year); else loadPlans()
    return true
  }

  // 実績（完了）・見込（それ以外）を、事業×月で集計
  const actual = useMemo(() => {
    const m = new Map<string, { done: { sales: number; cost: number }; fc: { sales: number; cost: number } }>()
    const key = (b: string, i: number) => `${b}|${i}`
    for (const c of cards) {
      if (c.project.status === '未着手') continue   // まだ動いていない案件は、売上に入れない
      if (fiscalYearOf(c.project.sales_month) !== fy) continue
      const i = fiscalMonthIndex(c.project.sales_month)!
      const kk = key(c.business, i)
      const e = m.get(kk) || { done: { sales: 0, cost: 0 }, fc: { sales: 0, cost: 0 } }
      const t = c.project.status === '完了' ? e.done : e.fc
      t.sales += c.bnsSell; t.cost += c.bnsCost
      m.set(kk, e)
    }
    return (b: string | null, i: number) => {
      const out = { done: { sales: 0, cost: 0 }, fc: { sales: 0, cost: 0 } }
      for (const [kk, e] of m) {
        const [bb, ii] = kk.split('|')
        if (Number(ii) !== i || (b !== null && bb !== b)) continue
        out.done.sales += e.done.sales; out.done.cost += e.done.cost
        out.fc.sales += e.fc.sales; out.fc.cost += e.fc.cost
      }
      return out
    }
  }, [cards, fy])

  const businesses = [...BUSINESSES, UNCLASSIFIED]
  const series = (b: string | null) => MONTHS.map(i => {
    const planS = b === null ? sum(BUSINESSES.map(x => planOf(x, i)?.sales || 0)) : (planOf(b, i)?.sales || 0)
    const planC = b === null ? sum(BUSINESSES.map(x => planOf(x, i)?.cost || 0)) : (planOf(b, i)?.cost || 0)
    const a = actual(b, i)
    const sales = a.done.sales + a.fc.sales
    const cost = a.done.cost + a.fc.cost
    return { planS, planP: planS - planC, sales, profit: sales - cost, doneSales: a.done.sales, doneProfit: a.done.sales - a.done.cost }
  })
  const all = series(null)
  const isCur = fy === now.year
  const upTo = isCur ? now.month : fy < now.year ? 12 : 0
  const tot = (key: keyof typeof all[number], to = 12) => sum(all.slice(0, to).map(r => r[key]))

  const kpi = {
    ytdPlanS: tot('planS', upTo), ytdS: tot('sales', upTo), ytdPlanP: tot('planP', upTo), ytdP: tot('profit', upTo),
    fyPlanS: tot('planS'), fyS: tot('sales'), fyPlanP: tot('planP'), fyP: tot('profit'),
  }
  const rate = (a: number, b: number) => (b ? a / b : 0)

  return (
    <TopShell active="fy">
      <div className="max-w-6xl mx-auto px-4 py-5 pb-24">
        <div className="flex flex-wrap items-center gap-3 mb-1">
          <h1 className="text-[20px] font-semibold text-slate-900">{fy}年度の売上分析</h1>
          <select value={fy} onChange={e => setFy(Number(e.target.value))} className="border border-slate-200 rounded-lg px-2 py-1 text-[14px] bg-white">
            {[now.year - 1, now.year, now.year + 1].map(y => <option key={y} value={y}>{y}年度（{y}年4月〜{y + 1}年3月）</option>)}
          </select>
          <button onClick={() => setShowImport(true)} className="ml-auto text-[13px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50">シートから計画を読み込む</button>
        </div>
        <p className="text-[13px] text-slate-500 mb-4">
          売上は各案件の「売上計上月」で集計します（完了＝実績、それ以外＝見込）。金額は税別。計画は下の表に入力できます。
        </p>

        {planError && (
          <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 text-[13px] px-3 py-2">
            計画のテーブルがまだありません。SQLパッチ018を実行すると、計画を入力・保存できるようになります（実績の集計は今のままでも見られます）。
          </div>
        )}

        {loading ? <div className="text-slate-500 text-[14px]">読み込み中…</div> : (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
              <Tile label={`${isCur ? `${FY_MONTH_LABELS[now.month - 1]}まで` : '期間'}の売上達成`} value={formatPercent(rate(kpi.ytdS, kpi.ytdPlanS), 1)} sub={`${formatYen(kpi.ytdS)} / 計画 ${formatYen(kpi.ytdPlanS)}`} />
              <Tile label="利益達成" value={formatPercent(rate(kpi.ytdP, kpi.ytdPlanP), 1)} sub={`${formatYen(kpi.ytdP)} / 計画 ${formatYen(kpi.ytdPlanP)}`} />
              <Tile label="通期の売上達成（見込）" value={formatPercent(rate(kpi.fyS, kpi.fyPlanS), 1)} sub={`${formatYen(kpi.fyS)} / 計画 ${formatYen(kpi.fyPlanS)}`} />
              <Tile label="通期の利益達成（見込）" value={formatPercent(rate(kpi.fyP, kpi.fyPlanP), 1)} sub={`${formatYen(kpi.fyP)} / 計画 ${formatYen(kpi.fyPlanP)}`} />
              <Tile label="通期の利益率（見込）" value={formatPercent(rate(kpi.fyP, kpi.fyS), 1)} sub={`計画 ${formatPercent(rate(kpi.fyPlanP, kpi.fyPlanS), 1)}`} />
              <Tile label="利益差額（通期・計画比）" value={formatYen(kpi.fyP - kpi.fyPlanP)} sub="見込 − 計画" tone={kpi.fyP - kpi.fyPlanP < 0 ? 'bad' : 'good'} />
              <Tile label="今期売上の案件" value={`${cards.filter(c => c.project.status !== '未着手' && fiscalYearOf(c.project.sales_month) === fy).length}件`} sub={`うち完了 ${cards.filter(c => fiscalYearOf(c.project.sales_month) === fy && c.project.status === '完了').length}件`} />
              <Tile label="売上計上月が未設定" value={`${cards.filter(c => !c.project.sales_month && c.project.status === '進行中').length}件`} sub="進行中の案件のうち" />
            </div>

            <Chart rows={all} solidTo={upTo} />

            <div className="bg-white rounded-xl border border-slate-200 p-4 mb-5 overflow-x-auto">
              <SectionTitle>月別（全体・千円）</SectionTitle>
              <table className="w-full text-[13px] tabular-nums min-w-[760px]">
                <thead>
                  <tr className="text-slate-500">
                    <th className="text-left font-medium py-1.5 pr-2 w-32"></th>
                    {FY_MONTH_LABELS.map(l => <th key={l} className="text-right font-medium px-1.5">{l}</th>)}
                    <th className="text-right font-medium pl-2">合計</th>
                  </tr>
                </thead>
                <tbody>
                  {([
                    ['売上計画', 'planS'], ['売上 実績/見込', 'sales'], ['利益計画', 'planP'], ['利益 実績/見込', 'profit'],
                  ] as const).map(([label, key]) => (
                    <tr key={key} className="border-t border-slate-100">
                      <td className="py-1.5 pr-2 text-slate-700">{label}</td>
                      {all.map((r, i) => <td key={i} className="text-right px-1.5">{k(r[key])}</td>)}
                      <td className="text-right pl-2 font-semibold">{k(tot(key))}</td>
                    </tr>
                  ))}
                  {([['売上 計画差', 'sales', 'planS'], ['利益 計画差', 'profit', 'planP']] as const).map(([label, a, b]) => (
                    <tr key={label} className="border-t border-slate-100">
                      <td className="py-1.5 pr-2 text-slate-700">{label}</td>
                      {all.map((r, i) => <td key={i} className={`text-right px-1.5 ${r[a] - r[b] < 0 ? 'text-rose-600' : 'text-slate-700'}`}>{k(r[a] - r[b])}</td>)}
                      <td className={`text-right pl-2 font-semibold ${tot(a) - tot(b) < 0 ? 'text-rose-600' : ''}`}>{k(tot(a) - tot(b))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4 mb-5">
              <SectionTitle>事業別の達成度（通期）</SectionTitle>
              <div className="grid gap-3">
                {businesses.map(b => {
                  const s = series(b)
                  const planS = sum(s.map(r => r.planS)), act = sum(s.map(r => r.sales)), actP = sum(s.map(r => r.profit)), planP = sum(s.map(r => r.planP))
                  if (b === UNCLASSIFIED && act === 0) return null
                  const pct = planS ? Math.min(act / planS, 1.5) : 0
                  return (
                    <div key={b}>
                      <div className="flex flex-wrap items-baseline gap-x-4 text-[13px] mb-1">
                        <span className="font-semibold text-slate-900 text-[14px]">{b}</span>
                        <span className="text-slate-600">売上 {formatYen(act)}／計画 {formatYen(planS)}（{formatPercent(rate(act, planS), 1)}）</span>
                        <span className="text-slate-600">利益 {formatYen(actP)}／計画 {formatYen(planP)}（{formatPercent(rate(actP, planP), 1)}）</span>
                      </div>
                      <div className="h-3 rounded bg-slate-100 overflow-hidden">
                        <div className={`h-full ${pct >= 1 ? 'bg-emerald-600' : 'bg-emerald-400'}`} style={{ width: `${Math.min(pct, 1) * 100}%` }} />
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4 mb-5 overflow-x-auto">
              <SectionTitle>計画の入力（事業別・月別・円）</SectionTitle>
              <p className="text-[12px] text-slate-500 mb-1">金額をタップして入力します（計算式も使えます）。利益計画＝売上計画 − 原価計画。</p>
              <p className="text-[12px] text-slate-500 mb-2">
                上の「シートから計画を読み込む」で、事業計画シートの数字をまとめて入れられます。
                {plans.length > 0 && <>最終更新：{new Date(plans.reduce((m, p) => (p.updated_at && p.updated_at > m ? p.updated_at : m), '')).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</>}
              </p>
              <table className="w-full text-[13px] min-w-[1100px]">
                <thead>
                  <tr className="text-slate-500">
                    <th className="text-left font-medium py-1.5 pr-2 w-36">事業</th>
                    {FY_MONTH_LABELS.map(l => <th key={l} className="text-right font-medium px-1">{l}</th>)}
                    <th className="text-right font-medium pl-2">合計</th>
                  </tr>
                </thead>
                <tbody>
                  {BUSINESSES.flatMap(b => (['sales', 'cost'] as const).map(f => {
                    const vals = MONTHS.map(i => planOf(b, i)?.[f] || 0)
                    return (
                      <tr key={b + f} className="border-t border-slate-100">
                        <td className="py-1 pr-2 text-slate-700">{b} <span className="text-slate-400">{f === 'sales' ? '売上' : '原価'}</span></td>
                        {MONTHS.map(i => (
                          <td key={i} className="px-0.5 min-w-[88px]">
                            <InlineAmount value={planOf(b, i)?.[f] || 0} onCommit={v => savePlan(b, i, f, v)} boxed />
                          </td>
                        ))}
                        <td className="text-right pl-2 font-semibold tabular-nums">{formatYen(sum(vals))}</td>
                      </tr>
                    )
                  }))}
                </tbody>
              </table>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4">
              <SectionTitle>この年度に売上が立つ案件</SectionTitle>
              <ul className="divide-y divide-slate-100">
                {cards.filter(c => fiscalYearOf(c.project.sales_month) === fy)
                  .sort((a, b) => (a.project.sales_month || '').localeCompare(b.project.sales_month || ''))
                  .map(c => (
                    <li key={c.project.id}>
                      <a href={`/pjb/${c.project.id}`} className="grid grid-cols-[4rem_1fr_auto] gap-2 py-2 text-[13px] hover:bg-slate-50">
                        <span className="text-slate-500">{FY_MONTH_LABELS[(fiscalMonthIndex(c.project.sales_month) || 1) - 1]}</span>
                        <span className="truncate text-slate-900">{displayPeriodName(c.project)} <span className="text-slate-400">{c.business}／{c.project.status}</span></span>
                        <span className="tabular-nums text-slate-700">売上 {formatYen(c.bnsSell)}／利益 {formatYen(c.grossProfit)}</span>
                      </a>
                    </li>
                  ))}
              </ul>
              {cards.every(c => fiscalYearOf(c.project.sales_month) !== fy) && (
                <div className="text-[13px] text-slate-500 py-2">売上計上月を設定した案件がありません。各案件の画面の「案件情報」で設定してください。</div>
              )}
            </div>
          </>
        )}
      </div>
      {showImport && <ImportModal fy={fy} onClose={() => setShowImport(false)} onApply={applyImport} />}
    </TopShell>
  )
}

function ImportModal({ fy, onClose, onApply }: { fy: number; onClose: () => void; onApply: (year: number, plans: ImportResult['plans']) => Promise<boolean> }) {
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const parsed = useMemo(() => {
    if (!text.trim()) return null
    try { return { ok: extractPlans(parseTable(text)) } } catch (e) { return { error: (e as Error).message } }
  }, [text])
  const year = parsed && 'ok' in parsed && parsed.ok ? parsed.ok.fiscalYear ?? fy : fy

  const readFile = async (file: File | undefined) => { if (file) setText(await file.text()) }
  const apply = async () => {
    if (!parsed || !('ok' in parsed) || !parsed.ok) return
    setSaving(true)
    const ok = await onApply(year, parsed.ok.plans)
    if (!ok) setSaving(false)
  }

  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative bg-white w-full sm:max-w-xl rounded-t-2xl sm:rounded-2xl p-5 max-h-[90vh] overflow-y-auto">
        <div className="text-[17px] font-semibold text-slate-900 mb-1">シートから計画を読み込む</div>
        <ol className="text-[13px] text-slate-600 mb-3 list-decimal pl-5 grid gap-0.5">
          <li>事業計画のシートの「予定値」タブを開きます</li>
          <li>見出し（26年度・合計・26/4…）から「売上総利益」の行までを、ドラッグして選び、コピー（⌘C）します</li>
          <li>下の欄に貼り付け（⌘V）ます。CSVファイルを選んでもOKです</li>
        </ol>
        <textarea
          value={text} onChange={e => setText(e.target.value)} rows={6} placeholder="ここに貼り付け"
          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-[12px] font-mono"
        />
        <div className="flex items-center gap-2 mt-2">
          <label className="text-[13px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer">
            CSVファイルを選ぶ
            <input type="file" accept=".csv,.tsv,text/csv,text/plain" className="hidden" onChange={e => readFile(e.target.files?.[0])} />
          </label>
        </div>

        {parsed && 'error' in parsed && <div className="mt-3 text-[13px] text-rose-600">{parsed.error}</div>}
        {parsed && 'ok' in parsed && parsed.ok && (
          <div className="mt-3 rounded-lg border border-slate-200 p-3">
            <div className="text-[13px] font-semibold text-slate-800 mb-1.5">
              {year}年度として読み込みます{parsed.ok.fiscalYear === null && '（年度が読み取れないため、いま表示中の年度にします）'}
            </div>
            <table className="w-full text-[13px] tabular-nums">
              <thead><tr className="text-slate-500"><th className="text-left font-medium">事業</th><th className="text-right font-medium">売上計画（年間）</th><th className="text-right font-medium">原価計画（年間）</th></tr></thead>
              <tbody>
                {BUSINESSES.map(b => {
                  const ps = parsed.ok!.plans.filter(p => p.business === b)
                  return (
                    <tr key={b} className="border-t border-slate-100">
                      <td className="py-1">{b}</td>
                      <td className="text-right">{formatYen(sum(ps.map(p => p.sales)))}</td>
                      <td className="text-right">{formatYen(sum(ps.map(p => p.cost)))}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <div className="text-[12px] text-slate-500 mt-1.5">この年度の3事業の計画が、この内容で上書きされます。</div>
          </div>
        )}

        <div className="flex gap-2 mt-4">
          <button onClick={onClose} className="flex-1 border border-slate-300 rounded-lg py-2.5 text-[14px] text-slate-700">キャンセル</button>
          <button
            onClick={apply} disabled={saving || !parsed || !('ok' in parsed)}
            className="flex-1 bg-[#17382f] disabled:opacity-40 text-white rounded-lg py-2.5 text-[14px] font-medium"
          >{saving ? '保存中…' : '計画に反映する'}</button>
        </div>
      </div>
    </div>
  )
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'good' | 'bad' }) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-3">
      <div className="text-[12px] text-slate-500">{label}</div>
      <div className={`text-[22px] font-semibold tabular-nums mt-0.5 ${tone === 'bad' ? 'text-rose-600' : tone === 'good' ? 'text-emerald-700' : 'text-slate-900'}`}>{value}</div>
      {sub && <div className="text-[11px] text-slate-500 mt-0.5">{sub}</div>}
    </div>
  )
}

// キリのいい目盛り（0〜最大）を作る
function niceScale(max: number): { top: number; ticks: number[] } {
  const raw = Math.max(max, 1) / 4
  const pow = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map(m => m * pow).find(s => s >= raw) || 10 * pow
  const n = Math.ceil(max / step)
  return { top: step * n, ticks: Array.from({ length: n + 1 }, (_, i) => step * i) }
}
const signed = (v: number) => (v < 0 ? '-' : '+') + k(Math.abs(v))

// 累計の推移（売上/利益 × 計画/実績・見込）。案件進捗シートと同じく、数字を点の上に出し、下に計画との差を並べる。
// solidTo: 先頭から何か月分を「実績（実線・点つき）」とし、それ以降を「見込（点線）」にするか
function Chart({ rows, solidTo }: { rows: { planS: number; planP: number; sales: number; profit: number }[]; solidTo: number }) {
  const lines = [
    { label: '売上計画', data: cumulative(rows.map(r => r.planS)), color: '#94a3b8', plan: true },
    { label: '売上 実績/見込', data: cumulative(rows.map(r => r.sales)), color: '#0b6fb8', plan: false },
    { label: '利益計画', data: cumulative(rows.map(r => r.planP)), color: '#e0b84a', plan: true },
    { label: '利益 実績/見込', data: cumulative(rows.map(r => r.profit)), color: '#c2740f', plan: false },
  ]
  const W = 960, H = 330, L = 76, R = 28, T = 26, B = 30, GAP = 22
  const { top, ticks } = niceScale(Math.max(...lines.flatMap(l => l.data)))
  const X0 = L + 44   // 1か月目の位置。左の見出し（売上計画差など）と数字が重ならないよう、左を空ける
  const x = (i: number) => X0 + (i * (W - X0 - R)) / 11
  const y = (v: number) => T + (1 - v / top) * (H - T - B)
  const gapS = cumulative(rows.map(r => r.sales - r.planS))
  const gapP = cumulative(rows.map(r => r.profit - r.planP))
  const totalH = H + GAP * 2 + 10
  const pts = (d: number[], from: number, to: number) => d.slice(from, to).map((v, j) => `${x(from + j)},${y(v)}`).join(' ')
  const cut = Math.min(Math.max(solidTo, 0), 12)
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-4 mb-5">
      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1 mb-1">
        <SectionTitle>累計の推移</SectionTitle>
        {lines.map(l => (
          <span key={l.label} className="inline-flex items-center gap-1.5 text-[12px] text-slate-600">
            <svg width="26" height="8"><line x1="0" x2="26" y1="4" y2="4" stroke={l.color} strokeWidth={l.plan ? 2 : 3} strokeDasharray={l.plan ? undefined : '5 3'} /></svg>
            {l.label}
          </span>
        ))}
        <span className="text-[12px] text-slate-400">（単位：千円。実線の点＝実績、点線＝見込）</span>
      </div>
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 ${W} ${totalH}`} className="w-full h-auto min-w-[720px]">
          {ticks.map(t => (
            <g key={t}>
              <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="#e2e8f0" />
              <text x={L - 8} y={y(t) + 4} fontSize="12" textAnchor="end" fill="#64748b">{k(t)}</text>
            </g>
          ))}
          {FY_MONTH_LABELS.map((l, i) => <text key={l} x={x(i)} y={H - 8} fontSize="13" fontWeight="600" textAnchor="middle" fill="#475569">{l}</text>)}
          {/* 計画（細い実線） */}
          {lines.filter(l => l.plan).map(l => (
            <polyline key={l.label} fill="none" stroke={l.color} strokeWidth="2.5" points={pts(l.data, 0, 12)} />
          ))}
          {/* 実績（太い実線＋点）→ 見込（太い点線） */}
          {lines.filter(l => !l.plan).map(l => (
            <g key={l.label}>
              {cut > 1 && <polyline fill="none" stroke={l.color} strokeWidth="4" strokeLinejoin="round" points={pts(l.data, 0, cut)} />}
              {cut < 12 && <polyline fill="none" stroke={l.color} strokeWidth="3" strokeDasharray="7 5" points={pts(l.data, Math.max(cut - 1, 0), 12)} />}
              {l.data.map((v, i) => i < cut && <circle key={i} cx={x(i)} cy={y(v)} r="4" fill={l.color} />)}
            </g>
          ))}
          {/* 数字（実績/見込の累計）。白いふちを付けて、線に重なっても読めるようにする */}
          {lines.filter(l => !l.plan).map(l => l.data.map((v, i) => (
            <text key={l.label + i} x={x(i)} y={y(v) - 10} fontSize="12" fontWeight="600" textAnchor="middle" fill={l.color}
              stroke="#fff" strokeWidth="3" paintOrder="stroke">{k(v)}</text>
          )))}
          {/* 計画との差（累計） */}
          {([['売上計画差', gapS, '#0b6fb8'], ['利益計画差', gapP, '#c2740f']] as const).map(([label, g, color], r) => (
            <g key={label}>
              <text x={4} y={H + 16 + r * GAP} fontSize="13" fontWeight="700" fill={color}>{label}</text>
              {g.map((v, i) => (
                <text key={i} x={x(i)} y={H + 16 + r * GAP} fontSize="12.5" fontWeight="600" textAnchor="middle" fill={Math.round(v / 1000) < 0 ? '#e11d48' : '#334155'}>{signed(v)}</text>
              ))}
            </g>
          ))}
        </svg>
      </div>
    </div>
  )
}
