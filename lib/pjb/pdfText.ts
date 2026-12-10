// PDFの文字を、行ごとに取り出す（ブラウザの中だけで処理する。PDFは外に送らない）。
// 文字が入っていないPDF（スキャンした画像）は、取り出せない（空の配列が返る）。

type TextItem = { str: string; transform: number[]; width: number; height: number }
type PdfLib = { getDocument: (src: Record<string, unknown>) => { promise: Promise<{ numPages: number; getPage: (n: number) => Promise<{ getTextContent: () => Promise<{ items: unknown[] }> }>; destroy?: () => Promise<void> }> } }

const MAX_PAGES = 10   // 請求書は数ページまで。長いものは、先頭の10ページだけ読む

// 同じ高さにある文字を1行にまとめ、左から右へ並べる。文字のすき間が空いているところだけ空白を入れる
export async function extractPdfLines(lib: PdfLib, data: ArrayBuffer, opts: { cMapUrl?: string } = {}): Promise<string[]> {
  const doc = await lib.getDocument({ data: new Uint8Array(data), cMapUrl: opts.cMapUrl, cMapPacked: true, isEvalSupported: false }).promise
  const out: string[] = []
  try {
    for (let p = 1; p <= Math.min(doc.numPages, MAX_PAGES); p++) {
      const page = await doc.getPage(p)
      // PDFによっては、空白が制御文字で入っているので、ふつうの空白に直す
      const items = ((await page.getTextContent()).items as TextItem[])
        .filter(i => typeof i.str === 'string' && Array.isArray(i.transform))
        .map(i => ({ ...i, str: i.str.replace(/[\u0000-\u001f]/g, ' ') }))
        .filter(i => i.str.trim() !== '')
      const sorted = items.slice().sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4])
      const rows: TextItem[][] = []
      for (const it of sorted) {
        const row = rows[rows.length - 1]
        const tol = Math.max(2, (it.height || 10) * 0.4)
        if (row && Math.abs(row[0].transform[5] - it.transform[5]) <= tol) row.push(it)
        else rows.push([it])
      }
      for (const row of rows) {
        row.sort((a, b) => a.transform[4] - b.transform[4])
        let line = ''
        row.forEach((it, i) => {
          if (i > 0) {
            const prev = row[i - 1]
            const gap = it.transform[4] - (prev.transform[4] + (prev.width || 0))
            line += gap > Math.max(1, (it.height || 10) * 0.15) ? ' ' : ''
          }
          line += it.str
        })
        if (line.trim()) out.push(line.trim())
      }
    }
  } finally { await doc.destroy?.() }
  return out
}

// ブラウザ用：pdf.js（public/pdfjs に置いた作業用ファイル）を使って読む
export async function extractPdfLinesInBrowser(file: File): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.js'
  return extractPdfLines(pdfjs as unknown as PdfLib, await file.arrayBuffer(), { cMapUrl: '/pdfjs/cmaps/' })
}
