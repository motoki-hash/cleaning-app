// 請求書PDFから取り出した文字から、請求書番号・請求日・金額（税込）の候補を探す。
// 書式は購入先ごとに違うので、あくまで「候補」。画面では、必ず人が確認してから登録する。

export type AmountCandidate = { value: number; label: string; strong: boolean }
export type ParsedInvoice = {
  invoiceNo: string | null
  date: string | null            // YYYY-MM-DD
  dateGuess: boolean             // 「請求日」などの見出しが無く、文中の最初の日付を使った
  amount: number | null          // いちばん確からしい金額（税込の合計）
  amountCandidates: AmountCandidate[]
  textLength: number
}

// 全角を半角にそろえ、空白を詰める。「合 計」のように、文字の間に空白があっても同じに扱う
const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').trim().replace(/([\u3040-\u9fff])\s+(?=[\u3040-\u9fff])/g, '$1')

// 税込の合計を表す見出し（強い）／合計一般（弱い）
const STRONG = /(ご?請求(金額|合計|総額|額)|お?支払(い)?(金額|総額|額)|合計金額|総合計|税込(合計|金額|総額)|合計\s*[（(]\s*税込\s*[)）]|御請求金額|total\s*(amount|due)|amount\s*due|grand\s*total)/i
const WEAK = /(合計|total)/i
const EXCLUDE = /(税抜|税別|小計|subtotal|sub-total|消費税|内税|うち税|電話|tel|fax|〒|登録番号)/i

const AMOUNT_RE = /(?:[¥￥]|JPY)?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(?:円|-|―)?/g

function amountsIn(text: string): number[] {
  const out: number[] = []
  for (const m of text.matchAll(AMOUNT_RE)) {
    const raw = m[1]
    if (/^\d{11,}$/.test(raw.replace(/,/g, ''))) continue          // 登録番号・電話番号などの長い数字
    const n = Number(raw.replace(/,/g, ''))
    if (!isFinite(n) || n <= 0 || n >= 1e10) continue
    out.push(n)
  }
  return out
}

function findAmounts(lines: string[]): AmountCandidate[] {
  const cands = new Map<number, AmountCandidate>()
  const put = (value: number, label: string, strong: boolean) => {
    const cur = cands.get(value)
    if (!cur || (strong && !cur.strong)) cands.set(value, { value, label, strong })
  }
  lines.forEach((line, i) => {
    const strong = STRONG.test(line)
    const weak = !strong && WEAK.test(line)
    if (!strong && !weak) return
    if (!strong && EXCLUDE.test(line)) return
    // 見出しのあとに続く数字（同じ行）。なければ、次の行の最初の数字
    const idx = line.search(strong ? STRONG : WEAK)
    let vals = amountsIn(line.slice(idx))
    if (vals.length === 0 && lines[i + 1]) {
      const next = amountsIn(lines[i + 1])
      // 見出しが「税抜計 消費税 合計金額」のように横に並び、次の行に数字が並ぶ表は、見出しの位置に合わせて数字を選ぶ
      // （先頭の数字は税抜のことが多いので、そのまま取ると、税抜の金額を合計として読んでしまう）
      const cols = line.split(' ').filter(Boolean)
      const at = cols.findIndex(c => (strong ? STRONG : WEAK).test(c))
      if (cols.length >= 2 && next.length === cols.length && at >= 0) vals = [next[at]]
      else if (cols.length >= 2 && next.length > 1 && at === cols.length - 1) vals = [next[next.length - 1]]
      else vals = next.slice(0, 1)
    }
    if (vals.length === 0) return
    const label = line.slice(idx, idx + 14).trim()
    // 同じ行に複数ある場合（小計・税・合計が並ぶ表）は、いちばん大きいものが合計
    put(Math.max(...vals), label, strong)
  })
  return Array.from(cands.values()).sort((a, b) => Number(b.strong) - Number(a.strong) || b.value - a.value)
}

function findInvoiceNo(lines: string[]): string | null {
  const re = /(?:請求書?\s*(?:no\.?|番号|№)|請求番号|invoice\s*(?:no\.?|#|number)|伝票番号|請求書\s*#)\s*[:：#]?\s*([A-Za-z0-9][A-Za-z0-9\-_/]{2,})/i
  for (let i = 0; i < lines.length; i++) {
    let m = lines[i].match(re)
    if (!m && /^(請求書?\s*(no\.?|番号)|請求番号|invoice\s*(no\.?|#|number))\s*[:：]?\s*$/i.test(lines[i]) && lines[i + 1]) m = lines[i + 1].match(/^([A-Za-z0-9][A-Za-z0-9\-_/]{2,})/)
    if (m && !/^T\d{13}$/.test(m[1])) return m[1]
  }
  return null
}

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (y: number, mo: number, d: number) => (y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(mo)}-${pad(d)}` : null)
const DATE_RE = /(?:令和\s*(\d{1,2})\s*年|(\d{4})\s*[年/.\-])\s*(\d{1,2})\s*[月/.\-]\s*(\d{1,2})/
function dateIn(text: string): string | null {
  const m = text.match(DATE_RE)
  if (!m) return null
  const y = m[1] ? 2018 + Number(m[1]) : Number(m[2])
  return ymd(y, Number(m[3]), Number(m[4]))
}

function findDate(lines: string[]): { date: string | null; guess: boolean } {
  const label = /(請求日|発行日|請求年月日|ご請求日|作成日|invoice\s*date|issue\s*date|date|日付)/i
  const skip = /(期限|期日|納期|納品|支払|お支払|有効)/
  for (let i = 0; i < lines.length; i++) {
    if (!label.test(lines[i]) || skip.test(lines[i])) continue
    const d = dateIn(lines[i].slice(lines[i].search(label))) ?? (lines[i + 1] && !skip.test(lines[i + 1]) ? dateIn(lines[i + 1]) : null)
    if (d) return { date: d, guess: false }
  }
  for (const l of lines) { if (skip.test(l)) continue; const d = dateIn(l); if (d) return { date: d, guess: true } }
  return { date: null, guess: false }
}

export function parseInvoiceText(rawLines: string[]): ParsedInvoice {
  const lines = rawLines.map(norm).filter(Boolean)
  const amountCandidates = findAmounts(lines)
  const { date, guess } = findDate(lines)
  return {
    invoiceNo: findInvoiceNo(lines), date, dateGuess: guess,
    amount: amountCandidates[0]?.value ?? null, amountCandidates: amountCandidates.slice(0, 6),
    textLength: lines.join('').length,
  }
}
