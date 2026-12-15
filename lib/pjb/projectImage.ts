'use client'

import { useEffect, useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'

const BUCKET = 'pjb-files'   // 書類機能と同じ、非公開の保存先
const MAX_SIDE = 1000        // 一覧で軽く出せるよう、長い辺を1000pxに縮める

// 選んだ画像を、縮小したJPEGにする（スマホの大きな写真でも、軽くなる）
export async function toSmallJpeg(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    const img: HTMLImageElement = await new Promise((resolve, reject) => {
      const i = new Image()
      i.onload = () => resolve(i)
      i.onerror = () => reject(new Error('この画像は読み込めませんでした（JPEG・PNG・WebPを選んでください）'))
      i.src = url
    })
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
    const w = Math.max(1, Math.round(img.naturalWidth * scale)), h = Math.max(1, Math.round(img.naturalHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w; canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('画像を処理できませんでした')
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h)
    ctx.drawImage(img, 0, 0, w, h)
    const blob: Blob | null = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.82))
    if (!blob) throw new Error('画像を変換できませんでした')
    return blob
  } finally { URL.revokeObjectURL(url) }
}

// 案件の画像を保存して、場所（path）を返す
export async function uploadProjectImage(projectId: string, file: File): Promise<{ path?: string; error?: string }> {
  if (!/^image\//.test(file.type)) return { error: '画像のファイルを選んでください' }
  try {
    const blob = await toSmallJpeg(file)
    const path = `project-images/${projectId}-${Date.now()}.jpg`
    const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: false })
    if (up.error) return { error: `画像を保存できませんでした：${up.error.message}` }
    return { path }
  } catch (e) { return { error: e instanceof Error ? e.message : String(e) } }
}

// 画像の場所（path）→ 表示用のURL（1時間有効）。一覧で、まとめて作る
export function useImageUrls(paths: Array<string | null | undefined>): Map<string, string> {
  const key = useMemo(() => Array.from(new Set(paths.filter((p): p is string => !!p))).sort().join('|'), [paths])
  const [urls, setUrls] = useState<Map<string, string>>(new Map())
  useEffect(() => {
    const list = key ? key.split('|') : []
    if (list.length === 0) { setUrls(new Map()); return }
    let alive = true
    supabase.storage.from(BUCKET).createSignedUrls(list, 3600).then(({ data }) => {
      if (!alive || !data) return
      setUrls(new Map(data.flatMap(d => (d.signedUrl && d.path ? [[d.path, d.signedUrl] as [string, string]] : []))))
    })
    return () => { alive = false }
  }, [key])
  return urls
}

// 画像の表示位置「x y」（割合）。空欄・おかしな値は、真ん中
export function parseImagePos(v?: string | null): { x: number; y: number } {
  const m = (v ?? '').trim().split(/\s+/).map(Number)
  const ok = (n: number | undefined) => (typeof n === 'number' && Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 50)
  return { x: ok(m[0]), y: ok(m[1]) }
}
export const imagePosCss = (v?: string | null) => { const { x, y } = parseImagePos(v); return `${x}% ${y}%` }
