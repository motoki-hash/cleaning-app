'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { fetchAll } from '@/lib/pjb/fetchAll'
import { addDays, diffDays, parseYmd, roughWeekStart } from '@/lib/pjb/schedule'
import { recordScheduleBaseline, loadBaselines, type Baseline } from '@/lib/pjb/baselines'
import { logActivity } from '@/lib/pjb/activity'
import { fmtYmdJa } from '@/lib/pjb/meeting'
import { MILESTONE_KINDS, type Milestone } from '@/lib/pjb/ganttSummary'
import type { Project, ScheduleBar, ScheduleSet, ScheduleTask } from '@/lib/pjb/types'

// 概算スケジュールの「実績」と「基準計画」。バーの編集（上のガント）とは別に動く：ここで保存しても、バーや工程は変わらない。
// 予定日を過ぎても、実績が入っていなければ「完了」とは扱わない（実績未入力として出す）。
type Actual = { task_id: string; actual_start: string | null; actual_end: string | null }

export default function ScheduleActuals({ project, schedule, tasks, bars }: { project: Project; schedule: ScheduleSet; tasks: ScheduleTask[]; bars: ScheduleBar[] }) {
  const [actuals, setActuals] = useState<Map<string, Actual>>(new Map())
  const [missing, setMissing] = useState(false)
  const [base, setBase] = useState<Baseline | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [ms, setMs] = useState<Milestone[]>([])
  const [msMissing, setMsMissing] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const a = await fetchAll<Actual>(() => supabase.from('pjb_task_actuals').select('task_id, actual_start, actual_end').eq('project_id', project.id))
    if (a.error) { setMissing(/relation|does not exist|schema cache|Could not find/i.test(a.error.message)); return }
    setMissing(false)
    setActuals(new Map(a.data.map(x => [x.task_id, x])))
    const m = await supabase.from('pjb_milestones').select('*').eq('project_id', project.id).order('sort_order')
    if (m.error) setMsMissing(true); else { setMsMissing(false); setMs((m.data || []) as Milestone[]) }
    const b = await loadBaselines(project.id, 'schedule')
    setBase(b.list.find(x => !x.superseded_at) ?? null)
  }, [project.id])
  useEffect(() => { load() }, [load])

  // 予定（バーの最初の週〜最後の週）の日付
  const planned = useMemo(() => {
    const m = new Map<string, { start: Date; end: Date }>()
    if (!project.schedule_base_date) return m
    const baseDate = parseYmd(project.schedule_base_date)
    for (const t of tasks) {
      const mine = bars.filter(b => b.task_id === t.id && b.start_week != null && b.length_weeks != null)
      if (mine.length === 0) continue
      const from = Math.min(...mine.map(b => b.start_week as number))
      const to = Math.max(...mine.map(b => (b.start_week as number) + (b.length_weeks as number)))
      m.set(t.id, { start: roughWeekStart(baseDate, from), end: addDays(roughWeekStart(baseDate, to), -1) })
    }
    return m
  }, [tasks, bars, project.schedule_base_date])

  const save = async (t: ScheduleTask, patch: Partial<Actual>) => {
    const cur = actuals.get(t.id) ?? { task_id: t.id, actual_start: null, actual_end: null }
    const next = { ...cur, ...patch }
    setError('')
    const r = !next.actual_start && !next.actual_end
      ? await supabase.from('pjb_task_actuals').delete().eq('task_id', t.id)
      : await supabase.from('pjb_task_actuals').upsert({ task_id: t.id, project_id: project.id, actual_start: next.actual_start, actual_end: next.actual_end, updated_at: new Date().toISOString() })
    if (r.error) { setError(`保存できませんでした：${r.error.message}`); return }
    setActuals(prev => { const m = new Map(prev); if (!next.actual_start && !next.actual_end) m.delete(t.id); else m.set(t.id, next); return m })
  }

  // マイルストーン：種類ごとに1行。最初に日付を入れたとき、行を作る
  const saveMs = async (kind: string, patch: { planned_date?: string | null; actual_date?: string | null }) => {
    setError('')
    const cur = ms.find(x => x.kind === kind)
    const now = new Date().toISOString()
    const r = cur
      ? await supabase.from('pjb_milestones').update({ ...patch, updated_at: now }).eq('id', cur.id)
      : await supabase.from('pjb_milestones').insert({ project_id: project.id, kind, sort_order: MILESTONE_KINDS.indexOf(kind as typeof MILESTONE_KINDS[number]), ...patch })
    if (r.error) { setError(`保存できませんでした：${r.error.message}`); return }
    load()
  }

  const makeBaseline = async () => {
    const msg = base
      ? `この版「${schedule.name}」を、基準計画にします。\nいまの基準計画（${base.snapshot?.schedule.name ?? ''}）は、履歴として残ります。よろしいですか？`
      : `この版「${schedule.name}」を、基準計画（当初）にします。あとから版を直しても、基準は変わりません。よろしいですか？`
    if (!window.confirm(msg)) return
    setBusy(true); setError('')
    const r = await recordScheduleBaseline(project, schedule, tasks, bars, note.trim())
    setBusy(false)
    if (!r.ok) { setError(`基準計画にできませんでした：${r.error ?? ''}`); return }
    // マイルストーンの予定日を、基準日として写す（あとで予定日を直しても、基準は動かない）
    await Promise.all(ms.filter(x => x.planned_date).map(x => supabase.from('pjb_milestones').update({ baseline_date: x.planned_date }).eq('id', x.id)))
    await logActivity({ projectId: project.id, action: 'update', entityType: 'schedule', entityLabel: '基準計画', before: base?.snapshot?.schedule.name ?? '', after: schedule.name })
    setNote('')
    load()
  }

  const today = new Date(); const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const filled = tasks.filter(t => actuals.has(t.id)).length

  if (missing) {
    return <div className="mt-6 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-[13px] px-4 py-3">実績日と基準計画を使うには、Supabase の SQL Editor で <b>supabase-pj-budget-patch-040.sql</b> を実行してください。</div>
  }

  const baseOther = base && base.schedule_id !== schedule.id
  return (
    <details className="mt-6 rounded-xl border border-slate-200 bg-white" open={filled > 0}>
      <summary className="cursor-pointer select-none px-4 py-3 text-[14px] font-semibold text-slate-900">
        実績・基準計画 <span className="text-[12.5px] font-normal text-slate-500 ml-2">実績の入力 {filled}/{tasks.length}　基準計画 {base ? `あり（${base.snapshot?.schedule.name ?? ''}）` : 'なし'}</span>
      </summary>
      <div className="px-4 pb-4">
        <div className="flex flex-wrap items-center gap-2 mb-3 text-[13px]">
          <span className="text-slate-600">
            基準計画：{base ? <>{base.snapshot?.schedule.name}（{new Date(base.set_at).toLocaleDateString('ja-JP')}に設定{base.note ? `・${base.note}` : ''}）{baseOther && <span className="text-amber-700 ml-1">この版とは別の版です</span>}</> : <span className="text-slate-400">未設定（当初の工程を残せません）</span>}
          </span>
          <input value={note} onChange={e => setNote(e.target.value)} placeholder="メモ（基準にした理由）" className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-[13px] w-56" />
          <button onClick={makeBaseline} disabled={busy} className="px-3 py-1.5 rounded-lg border border-slate-300 text-[13px] text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-40">{base ? 'この版を、新しい基準計画にする' : 'この版を、基準計画にする'}</button>
        </div>
        <div className="mb-4">
          <div className="text-[13px] font-medium text-slate-800 mb-1.5">主要マイルストーン <span className="text-[12px] font-normal text-slate-400">全体会議の工程管理に出ます。「基準計画にする」を押すと、予定日が基準日として残ります</span></div>
          {msMissing ? <p className="text-[12.5px] text-amber-700">使うには、<b>supabase-pj-budget-patch-041.sql</b> を実行してください。</p> : (
            <div className="grid gap-x-6 gap-y-1.5 sm:grid-cols-[repeat(auto-fill,minmax(330px,1fr))]">
              {MILESTONE_KINDS.map(k => {
                const m = ms.find(x => x.kind === k)
                return (
                  <div key={k} className="flex items-center gap-2 text-[13px]">
                    <span className="w-16 shrink-0 text-slate-700">{k}</span>
                    <label className="text-[11.5px] text-slate-400">予定<input type="date" defaultValue={m?.planned_date ?? ''} onBlur={e => { if (e.target.value !== (m?.planned_date ?? '')) saveMs(k, { planned_date: e.target.value || null }) }} className="ml-1 px-1.5 py-1 rounded border border-slate-300 text-[13px] text-slate-800" /></label>
                    <label className="text-[11.5px] text-slate-400">実績<input type="date" defaultValue={m?.actual_date ?? ''} onBlur={e => { if (e.target.value !== (m?.actual_date ?? '')) saveMs(k, { actual_date: e.target.value || null }) }} className="ml-1 px-1.5 py-1 rounded border border-slate-300 text-[13px] text-slate-800" /></label>
                  </div>
                )
              })}
            </div>
          )}
        </div>
        {!project.schedule_base_date && <p className="text-[12.5px] text-amber-700 mb-2">スケジュールの開始月（基準日）が未設定のため、予定の日付は出せません。実績日は入力できます。</p>}
        {error && <p className="text-[13px] text-rose-600 mb-2">{error}</p>}
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="text-slate-500 text-[12px]"><tr className="border-b border-slate-100">
              <th className="text-left font-medium py-1.5 pr-3">区分・工程</th><th className="text-left font-medium py-1.5 pr-3">予定</th>
              <th className="text-left font-medium py-1.5 pr-3">実績の開始</th><th className="text-left font-medium py-1.5 pr-3">実績の完了</th><th className="text-left font-medium py-1.5">状態</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-50">
              {tasks.map(t => {
                const pl = planned.get(t.id)
                const a = actuals.get(t.id)
                let state: React.ReactNode = <span className="text-slate-300">—</span>
                if (a?.actual_end && pl) { const d = diffDays(pl.end, parseYmd(a.actual_end)); state = d > 0 ? <span className="text-rose-600">完了　予定より{d}日遅れ</span> : <span className="text-slate-500">完了</span> }
                else if (a?.actual_end) state = <span className="text-slate-500">完了</span>
                else if (a?.actual_start) state = pl && t0 > pl.end ? <span className="text-rose-600">着手済み　予定を{diffDays(pl.end, t0)}日超過</span> : <span className="text-slate-600">進行中</span>
                else if (pl && t0 > pl.end) state = <span className="text-rose-600" title="予定日を過ぎていますが、完了の実績が入っていません">期限超過（実績未入力）</span>
                else if (pl && t0 >= pl.start) state = <span className="text-amber-700" title="予定では着手しているはずですが、実績が入っていません">開始予定を過ぎた（実績未入力）</span>
                else if (!pl) state = <span className="text-slate-400">予定なし</span>
                return (
                  <tr key={t.id}>
                    <td className="py-1.5 pr-3 whitespace-nowrap"><span className="text-slate-400 text-[12px] mr-1.5">{t.category}</span>{t.name}</td>
                    <td className="py-1.5 pr-3 whitespace-nowrap tabular-nums text-slate-600">{pl ? `${fmtYmdJa(pl.start)} 〜 ${fmtYmdJa(pl.end)}` : <span className="text-slate-300">—</span>}</td>
                    <td className="py-1.5 pr-3"><input type="date" defaultValue={a?.actual_start ?? ''} onBlur={e => { if (e.target.value !== (a?.actual_start ?? '')) save(t, { actual_start: e.target.value || null }) }} className="px-2 py-1 rounded border border-slate-300 text-[13px]" /></td>
                    <td className="py-1.5 pr-3"><input type="date" defaultValue={a?.actual_end ?? ''} onBlur={e => { if (e.target.value !== (a?.actual_end ?? '')) save(t, { actual_end: e.target.value || null }) }} className="px-2 py-1 rounded border border-slate-300 text-[13px]" /></td>
                    <td className="py-1.5 whitespace-nowrap">{state}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </details>
  )
}
