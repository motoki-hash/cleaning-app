'use client'

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { LINK_TYPES, linkHref, linkTypeLabel, loadRiskLinks, loadTargets, type LinkType, type RiskLink } from '@/lib/pjb/riskLinks'

// リスクの対象（任意）。結びつけると、原因の工程・発注・予算などへ、ここから移動できる。結びつけなくても、リスクは登録できる。
export default function RiskTargets({ riskId, projectId }: { riskId: string; projectId: string }) {
  const [links, setLinks] = useState<RiskLink[]>([])
  const [missing, setMissing] = useState(false)
  const [type, setType] = useState<LinkType | ''>('')
  const [opts, setOpts] = useState<Array<{ id: string; label: string }>>([])
  const [pick, setPick] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => { const r = await loadRiskLinks(riskId); setLinks(r.list); setMissing(r.missing) }, [riskId])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    setPick(''); setText(''); setOpts([])
    if (type && type !== 'admin') loadTargets(type, projectId).then(setOpts)
  }, [type, projectId])

  const add = async () => {
    if (!type) return
    const label = type === 'admin' ? text.trim() : opts.find(o => o.id === pick)?.label ?? ''
    if (!label) { setError(type === 'admin' ? '名前を入れてください' : '対象を選んでください'); return }
    setBusy(true); setError('')
    const { error: e } = await supabase.from('pjb_risk_links').insert({ risk_id: riskId, target_type: type, target_id: type === 'admin' ? null : pick, label })
    setBusy(false)
    if (e) { setError(`結びつけられませんでした：${e.message}`); return }
    setType(''); load()
  }
  const remove = async (id: string) => {
    const { error: e } = await supabase.from('pjb_risk_links').delete().eq('id', id)
    if (e) { setError(`外せませんでした：${e.message}`); return }
    load()
  }

  if (missing) return <section><div className="text-[13px] font-medium text-slate-800 mb-1">対象（任意）</div><div className="text-[12px] text-amber-700">使うには、<b>supabase-pj-budget-patch-042.sql</b> を実行してください。</div></section>
  const input = 'px-2 py-1.5 rounded-lg border border-slate-300 text-[13px] bg-white'
  return (
    <section>
      <div className="text-[13px] font-medium text-slate-800 mb-1.5">対象（任意） <span className="text-[11.5px] font-normal text-slate-400">どの工程・発注・予算などに関わるか</span></div>
      {links.length === 0 && <div className="text-[12.5px] text-slate-400 mb-2">結びつけていません</div>}
      <div className="space-y-1 mb-2">
        {links.map(l => (
          <div key={l.id} className="flex items-center gap-2 text-[13px]">
            <span className="px-1.5 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-600 text-[11.5px]">{linkTypeLabel(l.target_type)}</span>
            {l.target_type === 'admin' ? <span className="flex-1 text-slate-800">{l.label}</span>
              : <a href={linkHref(projectId, l.target_type)} className="flex-1 text-blue-600 hover:underline" title="その画面を開く">{l.label}</a>}
            <button onClick={() => remove(l.id)} className="text-[12px] text-slate-400 hover:text-rose-600">外す</button>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <select value={type} onChange={e => setType(e.target.value as LinkType | '')} className={input}>
          <option value="">対象を足す…</option>
          {LINK_TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        {type === 'admin' && <input value={text} onChange={e => setText(e.target.value)} placeholder="例：確認申請の事前協議" className={`${input} flex-1 min-w-[160px]`} />}
        {type && type !== 'admin' && (opts.length === 0
          ? <span className="text-[12px] text-slate-400">この案件に、選べる{linkTypeLabel(type)}がありません</span>
          : <select value={pick} onChange={e => setPick(e.target.value)} className={`${input} flex-1 min-w-[160px] max-w-[300px]`}><option value="">選ぶ…</option>{opts.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}</select>)}
        {type && <button onClick={add} disabled={busy} className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-[13px] disabled:opacity-40">結びつける</button>}
      </div>
      {error && <div className="text-[12.5px] text-rose-600 mt-1">{error}</div>}
    </section>
  )
}
