// 取り込み箱の請求書に、案件の「候補」を出すための照合（自動では割り当てない。人が選ぶ前の、提案だけ）。
// 請求書の件名・メモ・備考に、案件名の特徴的な言葉（「マヨビエント」「赤坂ウエスト」など）が入っているかを見る。
// 「1期」「2期」が件名にあるときは、同じ期の案件だけを候補にする。

type P = { id: string; name: string; period_no?: number | null; period_label?: string | null }

const GENERIC = new Set(['illi', 'stays', 'hotels', 'hotel', 'residence', 'kyo', 'setup', 'office', 'pj', 'project', 'bns', '改修工事', '工事', '新築', '改修', 'リニューアル', 'プロジェクト', 'ビル', 'ホテル', '設計', 'デザイン', 'ffe', 'ose', '期', '仮称', '新規', '追加'])
const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')

// 案件名から、照合に使う言葉を取り出す
export function nameKeys(name: string): string[] {
  const out = new Set<string>()
  for (const raw of name.normalize('NFKC').split(/[\s・･\-_/()（）【】\[\]「」、,]+/)) {
    let t = raw.toLowerCase().replace(/(ビル|pj)$/i, '')
    if (!t || GENERIC.has(t) || GENERIC.has(raw.toLowerCase())) continue
    if (/^\d+期?$/.test(t)) continue
    if (t.length >= 2) out.add(t)
  }
  return Array.from(out)
}

const periodsIn = (text: string): number[] => Array.from(text.matchAll(/(\d{1,2})期/g)).map(m => Number(m[1]))

export function suggestProjects(billing: { title: string; memo: string; note?: string }, projects: P[], prefer?: Set<string>): string[] {
  const text = norm(`${billing.title} ${billing.memo} ${billing.note ?? ''}`)
  if (!text) return []
  const periods = periodsIn(text)
  const scored: Array<{ id: string; score: number }> = []
  for (const p of projects) {
    const keys = nameKeys(p.name)
    if (keys.length === 0) continue
    const hit = keys.filter(k => text.includes(norm(k))).length
    if (hit === 0) continue
    const pno = p.period_no ?? (p.period_label ? Number((p.period_label.match(/\d+/) ?? [])[0]) || null : null)
    if (periods.length > 0 && pno && !periods.includes(pno)) continue
    // 件名に期があって、案件の期とも合えば、加点。同じ取引先の請求書が入っている案件も、少し加点
    scored.push({ id: p.id, score: hit * 10 + (periods.length > 0 && pno && periods.includes(pno) ? 5 : 0) + (prefer?.has(p.id) ? 2 : 0) })
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, 3).map(s => s.id)
}
