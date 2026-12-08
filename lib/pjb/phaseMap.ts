import { PHASES as MEETING_PHASES, type Phase as MeetingPhase } from './meeting'
import type { Phase as ResourcePhase } from './resource'

// フェーズの対応表（全体会議の5段階 ⇔ リソース管理の6段階）。
// 係数・負荷の計算には使わない（リソース管理の計算は、これまでと同じ）。画面間のズレを見つけるためだけの表。
//   リソースの「計画」「ステイ」は、着工前の段階なので、会議の「企画・設計」「見積・契約」のどちらでも合う
//   「オープン月」は、OPEN日の前（検査・OPEN準備）と後（OPEN済・是正）の両方がありうる
export const MEETING_PHASES_OF_RESOURCE: Record<ResourcePhase, readonly MeetingPhase[]> = {
  plan: [MEETING_PHASES[0], MEETING_PHASES[1]],
  stay: [MEETING_PHASES[0], MEETING_PHASES[1]],
  construction: [MEETING_PHASES[2]],
  closing: [MEETING_PHASES[3]],
  openMonth: [MEETING_PHASES[3], MEETING_PHASES[4]],
  done: [MEETING_PHASES[4]],
}

// リソース側のその時点のフェーズと、会議側のフェーズが合っているか。どちらかが分からなければ null（判定不可）
export function phaseAgree(resource: ResourcePhase | null, meeting: MeetingPhase | null | undefined): boolean | null {
  if (!resource || !meeting) return null
  return MEETING_PHASES_OF_RESOURCE[resource].includes(meeting)
}
