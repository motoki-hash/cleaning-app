import { supabase } from '@/lib/supabase'
import { fetchAll } from './fetchAll'

// リスクの対象（任意）。対象は種類ごとに別の表なので、IDと「結びつけた時点の名前」を持つ。
export const LINK_TYPES = [
  ['task', '工程'], ['milestone', 'マイルストーン'], ['order', '発注'], ['change', '追加工事'], ['ve', 'VE'],
  ['budget', '予算項目'], ['ffe', 'FFE'], ['admin', '行政対応'], ['payment', '支払'], ['investor', '投資家請求'],
] as const
export type LinkType = typeof LINK_TYPES[number][0]
export type RiskLink = { id: string; risk_id: string; target_type: LinkType; target_id: string | null; label: string; created_at: string }
export const linkTypeLabel = (t: string) => LINK_TYPES.find(x => x[0] === t)?.[1] ?? t
// 対象の種類 → 案件の中の、その画面
export const linkHref = (projectId: string, t: LinkType) => `/pjb/${projectId}${({ task: '/schedule', milestone: '/schedule', order: '/orders', change: '/cost-ve', ve: '/cost-ve', budget: '/budget', ffe: '/ffe', admin: '', payment: '/payments', investor: '/investors' } as Record<LinkType, string>)[t]}`

type Opt = { id: string; label: string }
// 選べる対象を、その案件の分だけ読む
export async function loadTargets(type: LinkType, projectId: string): Promise<Opt[]> {
  const q = async (table: string, cols: string, label: (r: Record<string, unknown>) => string) => {
    const r = await fetchAll<Record<string, unknown>>(() => supabase.from(table).select(cols).eq('project_id', projectId))
    return r.data.map(x => ({ id: String(x.id), label: label(x) })).filter(x => x.label.trim())
  }
  switch (type) {
    case 'task': return q('pjb_schedule_tasks', 'id, category, name, kind', r => r.kind === 'rough' ? `${r.category}　${r.name}` : '')
    case 'milestone': return q('pjb_milestones', 'id, kind, name', r => (r.kind === 'その他' ? String(r.name) : String(r.kind)))
    case 'order': case 'payment': return q('pjb_orders', 'id, title', r => String(r.title ?? ''))
    case 'change': return q('pjb_additional_works', 'id, title', r => String(r.title ?? ''))
    case 've': return q('pjb_ve_items', 'id, content, target_item', r => String(r.target_item || r.content || ''))
    case 'budget': return q('pjb_budget_categories', 'id, name', r => String(r.name ?? ''))
    case 'ffe': return q('pjb_ffe_items', 'id, name', r => String(r.name ?? ''))
    case 'investor': return q('pjb_investors', 'id, name', r => String(r.name ?? ''))
    default: return []   // 行政対応：名前だけ入れる
  }
}

export async function loadRiskLinks(riskId: string): Promise<{ list: RiskLink[]; missing: boolean }> {
  const { data, error } = await supabase.from('pjb_risk_links').select('*').eq('risk_id', riskId).order('created_at')
  if (error) return { list: [], missing: /relation|does not exist|schema cache|Could not find/i.test(error.message) }
  return { list: (data || []) as RiskLink[], missing: false }
}
