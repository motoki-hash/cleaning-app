import { supabase } from '@/lib/supabase'
import { currentMemberName } from './member'

export async function logActivity(params: {
  projectId: string
  action: string
  entityType: string
  entityLabel?: string
  before?: string | number | null
  after?: string | number | null
}) {
  const { data: { user } } = await supabase.auth.getUser()
  // 名前を選んでいるときだけ actor_name を付ける（列はSQLパッチ044で追加。名前を選べるのは、パッチ実行後だけ）
  const actor = currentMemberName()
  await supabase.from('pjb_activity_log').insert({
    project_id: params.projectId,
    user_email: user?.email || null,
    ...(actor ? { actor_name: actor } : {}),
    action: params.action,
    entity_type: params.entityType,
    entity_label: params.entityLabel || null,
    before_value: params.before === undefined || params.before === null ? null : String(params.before),
    after_value: params.after === undefined || params.after === null ? null : String(params.after),
  })
}
