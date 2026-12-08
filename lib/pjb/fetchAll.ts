// Supabase（PostgREST）は1回の取得が最大1,000行で、超えた分はエラーなしで切り捨てられる。
// 件数が増えても集計が欠けないよう、1,000行ずつ続けて取得してつなげる。
// make は呼ぶたびに新しい問い合わせ（select…eq…）を返す関数。並びが安定するよう id の昇順を最後に足す。

type Query = any

export const PAGE_SIZE = 1000

export async function fetchAll<T = any>(
  make: () => Query,
  pageSize: number = PAGE_SIZE,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const all: T[] = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await make().order('id').range(from, from + pageSize - 1)
    if (error) return { data: all, error }
    const rows = (data || []) as T[]
    all.push(...rows)
    if (rows.length < pageSize) break
  }
  return { data: all, error: null }
}
