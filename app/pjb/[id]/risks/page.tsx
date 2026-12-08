'use client'

import { useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import Shell from '../../components/Shell'
import { useProjectData } from '@/lib/pjb/useProjectData'
import { useProjectControl } from '@/lib/pjb/useProjectControl'
import { supabase } from '@/lib/supabase'
import { SectionTitle } from '../../components/ui'
import RiskView from '../../meeting/RiskView'
import RiskDrawer from '../../meeting/RiskDrawer'
import { todayYmd } from '../../meeting/shared'

// この案件のリスク・ペンディングと、会議の決定事項。全体会議と同じデータ（同じテーブル）で、ここでも見る・直す・登録できる。
export default function ProjectRisksPage() {
  const { id } = useParams<{ id: string }>()
  const { project, loading, notFound, reload: reloadProject } = useProjectData(id)
  const c = useProjectControl(project)
  const [openRiskId, setOpenRiskId] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState('')

  if (notFound) return <div className="p-8 text-center text-slate-400 text-[14px]">プロジェクトが見つかりません</div>
  if (loading || !project) return <Shell projectId={id} active="risks" onQuickAdded={reloadProject}><p className="text-center text-[14px] text-slate-400 py-10">読み込み中…</p></Shell>

  const openRisk = openRiskId ? c.risks.find(r => r.id === openRiskId) ?? null : null
  const today = todayYmd()
  const decisions = c.decisions
  const toggleDone = async (d: { id: string; done: boolean }) => {
    setError('')
    const { error: e } = await supabase.from('pjb_meeting_decisions').update({ done: !d.done, done_at: d.done ? null : new Date().toISOString() }).eq('id', d.id)
    if (e) { setError(`更新できませんでした：${e.message}`); return }
    c.reload()
  }

  return (
    <Shell projectId={id} projectName={project.name} projectStatus={project.status} active="risks" onQuickAdded={reloadProject}>
      <div className="flex items-center justify-between">
        <SectionTitle>リスク・ペンディング</SectionTitle>
        <Link href="/pjb/meeting?view=risk" className="text-[13px] text-slate-400 hover:underline">全体会議のリスク管理 ›</Link>
      </div>
      {c.loading ? <p className="text-[13px] text-slate-400 py-6">読み込み中…</p> : (
        <RiskView projects={[project]} risks={c.risks} cols={c.riskCols} onOpenRisk={setOpenRiskId} onNew={() => { setOpenRiskId(null); setCreating(true) }} />
      )}

      <SectionTitle>会議の決定事項</SectionTitle>
      {error && <p className="text-[13px] text-rose-600 mb-2">{error}</p>}
      {decisions.length === 0 ? <p className="text-[13px] text-slate-400">この案件の決定事項はまだありません（全体会議の会議モードで記録します）。</p> : (
        <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
          {decisions.map(d => {
            const over = !d.done && !!d.due_date && d.due_date < today
            return (
              <div key={d.id} className="flex items-start gap-3 px-4 py-2.5">
                <input type="checkbox" checked={d.done} onChange={() => toggleDone(d)} className="mt-1" aria-label="完了にする" />
                <div className="flex-1">
                  <div className={`text-[13px] leading-snug whitespace-pre-wrap ${d.done ? 'text-slate-400 line-through' : 'text-slate-900'}`}>{d.decision}</div>
                  <div className="text-[12px] text-slate-400 mt-0.5">
                    {new Date(d.created_at).toLocaleDateString('ja-JP')}{d.owner ? `　担当 ${d.owner}` : ''}
                    {d.due_date && <span className={over ? 'text-rose-600 font-medium' : ''}>　期限 {d.due_date.slice(5).replace('-', '/')}{over ? '（超過）' : ''}</span>}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {openRisk && <RiskDrawer key={openRisk.id} risk={openRisk} projects={[project]} full={c.riskCols} onChanged={c.reload} onCreated={() => {}} onClose={() => setOpenRiskId(null)} />}
      {creating && <RiskDrawer key="new" risk={null} projects={[project]} defaultProjectId={id} full={c.riskCols} onChanged={c.reload} onCreated={rid => { setCreating(false); setOpenRiskId(rid) }} onClose={() => setCreating(false)} />}
    </Shell>
  )
}
