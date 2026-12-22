import { PHASES as MEETING_PHASES, type Phase as MeetingPhase } from './meeting'
import type { Phase as ResourcePhase } from './resource'

// フェーズの対応表（全体会議の5段階 ⇔ リソース管理の、工程表の分類ごとのフェーズ）。
// 係数・負荷の計算には使わない。画面間のズレを見つけるためだけの表。
//   「オープン月」は、OPEN日の前（検査・OPEN準備）と後（OPEN済・是正）の両方がありうる
export const MEETING_PHASES_OF_RESOURCE: Record<ResourcePhase, readonly MeetingPhase[]> = {
  plan_design: [MEETING_PHASES[0], MEETING_PHASES[1]],
  budget_contract: [MEETING_PHASES[0], MEETING_PHASES[1]],
  admin: [MEETING_PHASES[0], MEETING_PHASES[1], MEETING_PHASES[2], MEETING_PHASES[3]],
  construction: [MEETING_PHASES[2]],
  correction: [MEETING_PHASES[3], MEETING_PHASES[4]],
  inspection: [MEETING_PHASES[3]],
  open_prep: [MEETING_PHASES[2], MEETING_PHASES[3]],
  operation: [MEETING_PHASES[2], MEETING_PHASES[3], MEETING_PHASES[4]],
  stay: [MEETING_PHASES[0], MEETING_PHASES[1]],
  openMonth: [MEETING_PHASES[3], MEETING_PHASES[4]],
  done: [MEETING_PHASES[4]],
}

// リソース側のその時点のフェーズと、会議側のフェーズが合っているか。どちらかが分からなければ null（判定不可）
export function phaseAgree(resource: ResourcePhase | null, meeting: MeetingPhase | null | undefined): boolean | null {
  if (!resource || !meeting) return null
  return MEETING_PHASES_OF_RESOURCE[resource].includes(meeting)
}
