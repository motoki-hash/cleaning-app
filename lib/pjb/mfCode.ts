// 請求書コード：案件ごとに自動で決まる印。マネーフォワードの請求書の「メモ」に貼ると、取り込み時にその案件へ自動で入る。
// 案件のID（UUID）の先頭6文字から作る（データベースの追加は不要）。例：PJ-1A2B3C
export const invoiceCodeOf = (projectId: string) => `PJ-${projectId.replace(/-/g, '').slice(0, 6).toUpperCase()}`

// 文章の中から、請求書コードを探す（全角の英数・ハイフンも読む）
export function findInvoiceCodes(...texts: string[]): string[] {
  const s = texts.join('\n').replace(/[Ａ-Ｚａ-ｚ０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[‐－−ー–—]/g, '-')
  const out = new Set<string>()
  for (const m of Array.from(s.matchAll(/PJ-([0-9A-F]{6})(?![0-9A-F])/gi))) out.add(`PJ-${m[1].toUpperCase()}`)
  return Array.from(out)
}
